import os
import time
import socket
import threading
from typing import Dict, Any, Tuple, Optional, List
from datetime import datetime

try:
    from supabase import create_client, Client
    HAS_SUPABASE = True
except ImportError:
    HAS_SUPABASE = False
    Client = Any

from backend.database import (
    get_setting, update_setting,
    get_pkt_now,
    get_companies,
    get_unsynced_employees, mark_employees_synced,
    get_unsynced_attendance_logs, mark_attendance_logs_synced,
    get_unsynced_detection_events, mark_detection_events_synced,
    get_unsynced_unknown_faces, mark_unknown_faces_synced,
    get_sync_summary
)

def _dedupe_payload(payload: list, conflict_cols_csv: str) -> list:
    """Deduplicates a batch by conflict key columns (keeping latest) to prevent Postgres 21000 ON CONFLICT errors."""
    cols = [c.strip() for c in conflict_cols_csv.split(",") if c.strip()]
    if not cols or not payload:
        return payload
    deduped = {}
    for row in payload:
        key = tuple(row.get(c) for c in cols)
        deduped[key] = row
    return list(deduped.values())

def _clean_supabase_url(url: str) -> str:
    cleaned = (url or "").strip()
    while cleaned.endswith("/"):
        cleaned = cleaned[:-1]
    if cleaned.endswith("/rest/v1"):
        cleaned = cleaned[:-8]
    while cleaned.endswith("/"):
        cleaned = cleaned[:-1]
    return cleaned

class SupabaseSyncService:
    def __init__(self):
        self.client: Optional[Client] = None
        self.cached_url: str = ""
        self.cached_key: str = ""
        self.is_online: bool = False
        self.is_syncing: bool = False
        self.last_sync_time: str = get_setting("last_sync_time", "")
        self.last_error: str = ""
        self.sync_lock = threading.Lock()
        
        self.worker_thread: Optional[threading.Thread] = None
        self.running: bool = False

    def get_client(self, force_refresh: bool = False) -> Optional[Client]:
        if not HAS_SUPABASE:
            self.last_error = "supabase python library is not installed"
            return None

        url = _clean_supabase_url(get_setting("supabase_url", ""))
        key = get_setting("supabase_key", "").strip()

        if not url or not key:
            self.client = None
            self.cached_url = ""
            self.cached_key = ""
            return None

        if self.client is None or force_refresh or url != self.cached_url or key != self.cached_key:
            try:
                self.client = create_client(url, key)
                self.cached_url = url
                self.cached_key = key
            except Exception as e:
                self.last_error = f"Client init error: {str(e)}"
                self.client = None

        return self.client

    def is_internet_available(self, timeout: float = 2.5) -> bool:
        """Quick socket connection to 8.8.8.8:53 or 1.1.1.1:53 to verify outbound connectivity."""
        try:
            socket.setdefaulttimeout(timeout)
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.connect(("8.8.8.8", 53))
            return True
        except Exception:
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                    s.connect(("1.1.1.1", 53))
                return True
            except Exception:
                return False

    def test_connection(self, url: Optional[str] = None, key: Optional[str] = None) -> Tuple[bool, str]:
        """Tests live reachability and authentication to Supabase."""
        if not HAS_SUPABASE:
            return False, "The 'supabase' package is not installed."

        test_url = _clean_supabase_url(url or get_setting("supabase_url", ""))
        test_key = (key or get_setting("supabase_key", "")).strip()

        if not test_url or not test_key:
            return False, "Supabase Project URL and API Key must be provided."

        try:
            temp_client = create_client(test_url, test_key)
            # Test query: check if companies and attendance_logs tables exist and respond
            temp_client.table("companies").select("id").limit(1).execute()
            temp_client.table("attendance_logs").select("id").limit(1).execute()
            self.is_online = True
            self.last_error = ""
            return True, "Successfully connected to Supabase! Multi-tenant tables are online and ready."
        except Exception as e:
            err_msg = str(e)
            if "relation" in err_msg and "does not exist" in err_msg:
                return False, "Connected to Supabase, but required tables were not found. Please execute 'supabase_schema.sql' in the Supabase SQL Editor."
            self.last_error = err_msg
            return False, f"Supabase connection test failed: {err_msg}"

    def get_status(self) -> Dict[str, Any]:
        """Provides status for the frontend header badge and settings card."""
        url = get_setting("supabase_url", "").strip()
        key = get_setting("supabase_key", "").strip()
        enabled = get_setting("supabase_sync_enabled", "1") == "1"
        summary = get_sync_summary()

        is_configured = bool(url and key)

        state = "disabled"
        if not is_configured:
            state = "not_configured"
        elif not enabled:
            state = "disabled"
        elif self.is_syncing:
            state = "syncing"
        elif self.is_online:
            state = "online"
        else:
            state = "offline"

        return {
            "is_configured": is_configured,
            "sync_enabled": enabled,
            "state": state,
            "is_online": self.is_online,
            "is_syncing": self.is_syncing,
            "last_sync_time": self.last_sync_time or get_setting("last_sync_time", ""),
            "last_error": self.last_error,
            "pending_records": summary["total_pending"],
            "pending_details": summary
        }

    def _has_column(self, client, table_name: str, column_name: str) -> bool:
        if not hasattr(self, '_col_cache'):
            self._col_cache = {}
        key = f"{table_name}:{column_name}"
        if key in self._col_cache:
            return self._col_cache[key]
        try:
            client.table(table_name).select(column_name).limit(1).execute()
            self._col_cache[key] = True
            return True
        except Exception:
            self._col_cache[key] = False
            return False

    def _sync_companies(self, client) -> Optional[str]:
        """Upserts all local company tenants to Supabase public.companies before syncing child rows."""
        try:
            companies = get_companies()
            if not companies:
                return None
            comp_payload = []
            for c in companies:
                comp_payload.append({
                    "id": c["id"],
                    "name": c["name"],
                    "slug": c["slug"],
                    "license_key": c.get("license_key") or f"LIC-{c['id']}",
                    "max_cameras": int(c.get("max_cameras") or 4),
                    "max_employees": int(c.get("max_employees") or 100),
                    "status": c.get("status") or "active",
                    "contact_email": c.get("contact_email") or "",
                    "contact_phone": c.get("contact_phone") or "",
                    "plan": c.get("plan") or "Enterprise Pro",
                })
            client.table("companies").upsert(comp_payload, on_conflict="id").execute()
            return None
        except Exception as e:
            return f"Companies: {str(e)}"

    def sync_now(self, max_batches: int = 5) -> Dict[str, Any]:
        """Executes a multi-tenant safe synchronization cycle from Local SQLite to Supabase."""
        if self.is_syncing:
            return {"success": False, "message": "Synchronization is already in progress.", "status": "syncing"}

        client = self.get_client()
        if not client:
            return {"success": False, "message": "Supabase is not configured.", "status": "not_configured"}

        with self.sync_lock:
            self.is_syncing = True
            synced_total = 0
            errors = []

            try:
                # 0. Sync Companies First (Satisfies Foreign Keys for all existing and new tenants)
                comp_err = self._sync_companies(client)
                if comp_err:
                    errors.append(comp_err)

                # 1. Sync Employees (Tenant Isolated via company_id)
                has_emp_comp = self._has_column(client, "employees", "company_id")
                emp_conflict = "company_id,employee_id" if has_emp_comp else "employee_id"
                for _ in range(max_batches):
                    unsynced_emp = get_unsynced_employees(limit=250)
                    if not unsynced_emp:
                        break
                    emp_payload = []
                    for e in unsynced_emp:
                        emp_row = {
                            "employee_id": e["employee_id"],
                            "name": e["name"],
                            "department": e.get("department", "General"),
                            "photo_path": e.get("photo_path", "")
                        }
                        if has_emp_comp:
                            emp_row["company_id"] = e.get("company_id") or "default-company"
                        emp_payload.append(emp_row)
                    try:
                        emp_batch = _dedupe_payload(emp_payload, emp_conflict)
                        client.table("employees").upsert(emp_batch, on_conflict=emp_conflict).execute()
                        mark_employees_synced([e["id"] for e in unsynced_emp])
                        synced_total += len(emp_batch)
                    except Exception as e:
                        errors.append(f"Employees: {str(e)}")
                        break

                # 2. Sync Official Attendance Logs in Batches (Tenant Isolated via company_id)
                has_att_img = self._has_column(client, "attendance_logs", "snapshot_image")
                has_att_cov = self._has_column(client, "attendance_logs", "covering_type")
                has_punch_type = self._has_column(client, "attendance_logs", "punch_type")
                has_shift_status = self._has_column(client, "attendance_logs", "shift_status")
                has_work_hours = self._has_column(client, "attendance_logs", "work_hours")
                has_att_comp = self._has_column(client, "attendance_logs", "company_id")
                att_conflict = "company_id,employee_id,date,time" if has_att_comp else "employee_id,date,time"

                for _ in range(max_batches):
                    unsynced_att = get_unsynced_attendance_logs(limit=400)
                    if not unsynced_att:
                        break
                    att_payload = []
                    for a in unsynced_att:
                        row = {
                            "local_id": a["id"],
                            "employee_id": a["employee_id"],
                            "employee_name": a["employee_name"],
                            "camera_id": a["camera_id"],
                            "camera_name": a["camera_name"],
                            "confidence": float(a["confidence"]),
                            "snapshot_path": a.get("snapshot_path", ""),
                            "date": a["date"],
                            "time": a["time"],
                            "timestamp": a.get("timestamp") or get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
                        }
                        if has_att_img:
                            row["snapshot_image"] = a.get("snapshot_image", "")
                        if has_att_cov:
                            row["covering_type"] = a.get("covering_type", "Normal")
                        if has_punch_type:
                            row["punch_type"] = a.get("punch_type", "IN")
                        if has_shift_status:
                            row["shift_status"] = a.get("shift_status", "On-Time")
                        if has_work_hours:
                            row["work_hours"] = float(a.get("work_hours", 0.0) or 0.0)
                        if has_att_comp:
                            row["company_id"] = a.get("company_id") or "default-company"
                        att_payload.append(row)
                    try:
                        att_batch = _dedupe_payload(att_payload, att_conflict)
                        client.table("attendance_logs").upsert(att_batch, on_conflict=att_conflict).execute()
                        mark_attendance_logs_synced([a["id"] for a in unsynced_att])
                        synced_total += len(att_batch)
                    except Exception as e:
                        errors.append(f"Attendance: {str(e)}")
                        break

                # 3. Sync Detection & Movement Events in Batches (Tenant Isolated via company_id)
                has_ev_img = self._has_column(client, "detection_events", "snapshot_image")
                has_ev_cov = self._has_column(client, "detection_events", "covering_type")
                has_ev_alert = self._has_column(client, "detection_events", "is_alert")
                has_ev_comp = self._has_column(client, "detection_events", "company_id")
                ev_conflict = "company_id,employee_id,date,time,camera_id" if has_ev_comp else "employee_id,date,time,camera_id"

                for _ in range(max_batches):
                    unsynced_events = get_unsynced_detection_events(limit=400)
                    if not unsynced_events:
                        break
                    events_payload = []
                    for ev in unsynced_events:
                        row = {
                            "local_id": ev["id"],
                            "employee_id": ev["employee_id"],
                            "employee_name": ev["employee_name"],
                            "camera_id": ev["camera_id"],
                            "camera_name": ev["camera_name"],
                            "confidence": float(ev["confidence"]),
                            "snapshot_path": ev.get("snapshot_path", ""),
                            "date": ev["date"],
                            "time": ev["time"],
                            "event_type": ev.get("event_type", "Passage / Re-entry"),
                            "timestamp": ev.get("timestamp") or get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
                        }
                        if has_ev_img:
                            row["snapshot_image"] = ev.get("snapshot_image", "")
                        if has_ev_cov:
                            row["covering_type"] = ev.get("covering_type", "Normal")
                        if has_ev_alert:
                            row["is_alert"] = int(ev.get("is_alert", 0))
                        if has_ev_comp:
                            row["company_id"] = ev.get("company_id") or "default-company"
                        events_payload.append(row)
                    try:
                        ev_batch = _dedupe_payload(events_payload, ev_conflict)
                        client.table("detection_events").upsert(ev_batch, on_conflict=ev_conflict).execute()
                        mark_detection_events_synced([ev["id"] for ev in unsynced_events])
                        synced_total += len(ev_batch)
                    except Exception as e:
                        errors.append(f"Events: {str(e)}")
                        break

                # 4. Sync Unknown Visitors in Batches (Tenant Isolated via company_id)
                has_unk_img = self._has_column(client, "unknown_faces", "snapshot_image")
                has_unk_cov = self._has_column(client, "unknown_faces", "covering_type")
                has_unk_alert = self._has_column(client, "unknown_faces", "is_alert")
                has_unk_comp = self._has_column(client, "unknown_faces", "company_id")

                for _ in range(max_batches):
                    unsynced_unknown = get_unsynced_unknown_faces(limit=300)
                    if not unsynced_unknown:
                        break
                    unknown_payload = []
                    for u in unsynced_unknown:
                        row = {
                            "local_id": u["id"],
                            "camera_id": u["camera_id"],
                            "camera_name": u["camera_name"],
                            "snapshot_path": u["snapshot_path"],
                            "confidence": float(u["confidence"] or 0.0),
                            "date": u["date"],
                            "time": u["time"],
                            "timestamp": u.get("timestamp") or get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
                        }
                        if has_unk_img:
                            row["snapshot_image"] = u.get("snapshot_image", "")
                        if has_unk_cov:
                            row["covering_type"] = u.get("covering_type", "Normal")
                        if has_unk_alert:
                            row["is_alert"] = int(u.get("is_alert", 0))
                        if has_unk_comp:
                            row["company_id"] = u.get("company_id") or "default-company"
                        unknown_payload.append(row)
                    try:
                        unk_batch = _dedupe_payload(unknown_payload, "snapshot_path")
                        client.table("unknown_faces").upsert(unk_batch, on_conflict="snapshot_path").execute()
                        mark_unknown_faces_synced([u["id"] for u in unsynced_unknown])
                        synced_total += len(unk_batch)
                    except Exception as e:
                        errors.append(f"Unknowns: {str(e)}")
                        break

                self.is_online = True
                self.last_sync_time = get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
                update_setting("last_sync_time", self.last_sync_time)
                
                if errors:
                    self.last_error = "; ".join(errors)
                    return {"success": False, "message": f"Partial sync ({synced_total} uploaded): {self.last_error}", "synced": synced_total}
                else:
                    self.last_error = ""
                    return {"success": True, "message": f"Successfully synced {synced_total} records to Supabase!", "synced": synced_total}

            except Exception as e:
                self.last_error = str(e)
                return {"success": False, "message": f"Sync error: {str(e)}"}
            finally:
                self.is_syncing = False

    def sync_delete_record(self, table_name: str, match_filters: Dict[str, Any]):
        """Deletes a record from Supabase if online so the cloud stays completely in sync."""
        client = self.get_client()
        if not client or not self.is_online:
            return
        
        def _delete_worker():
            try:
                query = client.table(table_name).delete()
                for k, v in match_filters.items():
                    query = query.eq(k, v)
                query.execute()
            except Exception:
                pass

        threading.Thread(target=_delete_worker, daemon=True).start()

    def start_background_worker(self, interval: int = 30):
        """Starts periodic sync loop in a background daemon thread."""
        if self.running:
            return

        self.running = True

        def _worker_loop():
            # Initial boot check after 5 seconds
            time.sleep(5.0)
            while self.running:
                try:
                    enabled = get_setting("supabase_sync_enabled", "1") == "1"
                    url = get_setting("supabase_url", "").strip()
                    key = get_setting("supabase_key", "").strip()

                    if enabled and url and key:
                        summary = get_sync_summary()
                        if summary["total_pending"] > 0:
                            self.sync_now()
                        else:
                            # Quick connectivity heartbeat
                            self.is_online = self.is_internet_available(timeout=2.0)
                except Exception as e:
                    pass

                time.sleep(interval)

        self.worker_thread = threading.Thread(target=_worker_loop, daemon=True, name="SupabaseSyncWorker")
        self.worker_thread.start()

    def stop(self):
        self.running = False


# Global Singleton Service
supabase_sync = SupabaseSyncService()
