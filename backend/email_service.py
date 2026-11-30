import os
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Dict, Tuple

from backend.database import get_setting


def get_smtp_config() -> Dict[str, str]:
    """Loads SMTP configuration from environment variables or Super Admin system_settings."""
    host = os.environ.get("SMTP_HOST", "").strip() or get_setting("smtp_host", "", company_id="default-company").strip()
    port = os.environ.get("SMTP_PORT", "").strip() or get_setting("smtp_port", "587", company_id="default-company").strip() or "587"
    user = os.environ.get("SMTP_USER", "").strip() or get_setting("smtp_user", "", company_id="default-company").strip()
    password = os.environ.get("SMTP_PASS", "").strip() or get_setting("smtp_pass", "", company_id="default-company").strip()
    sender = os.environ.get("SMTP_FROM", "").strip() or get_setting("smtp_from", "", company_id="default-company").strip() or user

    return {
        "host": host,
        "port": port,
        "user": user,
        "password": password,
        "sender": sender,
        "configured": bool(host and user and password),
    }


def send_email(to_email: str, subject: str, html_body: str, text_body: str = "") -> Tuple[bool, str]:
    """Sends an email via SMTP (TLS on 587 or SSL on 465). Returns (success, message)."""
    to_email = (to_email or "").strip()
    if not to_email or "@" not in to_email:
        return False, "Invalid recipient email address."

    cfg = get_smtp_config()
    if not cfg["configured"]:
        return False, "SMTP server is not configured. Configure SMTP in Super Admin Settings or environment variables."

    try:
        port = int(cfg["port"])
    except ValueError:
        port = 587

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = cfg["sender"]
    msg["To"] = to_email

    if text_body:
        msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    try:
        if port == 465:
            with smtplib.SMTP_SSL(cfg["host"], port, timeout=12) as server:
                server.login(cfg["user"], cfg["password"])
                server.sendmail(cfg["sender"], [to_email], msg.as_string())
        else:
            with smtplib.SMTP(cfg["host"], port, timeout=12) as server:
                server.ehlo()
                server.starttls()
                server.ehlo()
                server.login(cfg["user"], cfg["password"])
                server.sendmail(cfg["sender"], [to_email], msg.as_string())

        return True, f"Email successfully sent to {to_email}."
    except Exception as e:
        return False, f"SMTP delivery failed: {str(e)}"


def send_credentials_email(
    to_email: str,
    company_name: str,
    slug: str,
    username: str,
    password: str,
    plan_name: str,
    max_cameras: int,
    max_employees: int,
    portal_url: str,
) -> Tuple[bool, str]:
    """Sends provisioned tenant login credentials to the customer's email."""
    subject = f"Welcome to VisionAttend AI — Your {company_name} Account is Ready"

    text_body = (
        f"Hello {company_name} Team,\n\n"
        f"Your VisionAttend AI Enterprise subscription has been approved and provisioned!\n\n"
        f"Portal URL: {portal_url}\n"
        f"Company: {company_name} ({slug})\n"
        f"Plan: {plan_name} ({max_cameras} Cameras, {max_employees} Staff)\n"
        f"Admin Username: {username}\n"
        f"Initial Password: {password}\n\n"
        f"Please sign in and change your password from System Settings for security.\n\n"
        f"Regards,\nDigitalSofts VisionAttend Team"
    )

    html_body = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #f8fafc; padding: 24px; border-radius: 16px;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; box-shadow: 0 4px 12px rgba(0,0,0,0.04);">
        <div style="display: inline-block; background: #fff7ed; color: #ea580c; border: 1px solid #fed7aa; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; margin-bottom: 16px;">
          VisionAttend AI Enterprise
        </div>
        <h2 style="margin: 0 0 8px 0; color: #0f172a; font-size: 20px;">Your Company Portal is Active!</h2>
        <p style="margin: 0 0 20px 0; color: #475569; font-size: 14px; line-height: 1.5;">
          Your subscription request for <strong>{company_name}</strong> has been approved. Use the credentials below to sign in to your isolated dashboard.
        </p>

        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
          <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #334155;">
            <tr>
              <td style="padding: 6px 0; color: #64748b; width: 140px;">Portal URL:</td>
              <td style="padding: 6px 0; font-weight: 600;"><a href="{portal_url}" style="color: #ea580c; text-decoration: none;">{portal_url}</a></td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;">Admin Username:</td>
              <td style="padding: 6px 0; font-family: monospace; font-weight: 700; color: #0f172a;">{username}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;">Initial Password:</td>
              <td style="padding: 6px 0; font-family: monospace; font-weight: 700; color: #ea580c;">{password}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;">Plan Tier:</td>
              <td style="padding: 6px 0; font-weight: 600;">{plan_name} ({max_cameras} Cameras • {max_employees} Staff)</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #64748b;">Tenant Slug:</td>
              <td style="padding: 6px 0; font-family: monospace;">{slug}</td>
            </tr>
          </table>
        </div>

        <a href="{portal_url}" style="display: inline-block; background: linear-gradient(90deg, #ea580c, #f59e0b); color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 10px; font-weight: 700; font-size: 13px;">
          Sign In to Dashboard
        </a>

        <p style="margin: 20px 0 0 0; color: #94a3b8; font-size: 11px;">
          For security, please change your password after your first sign-in or use Forgot Password anytime on the login screen.
        </p>
      </div>
    </div>
    """
    return send_email(to_email, subject, html_body, text_body)


def send_password_reset_email(to_email: str, username: str, otp_code: str) -> Tuple[bool, str]:
    """Sends a 6-digit password reset verification code to the user's registered email."""
    subject = "VisionAttend AI — Password Reset Verification Code"

    text_body = (
        f"Hello {username},\n\n"
        f"We received a request to reset your VisionAttend AI password.\n\n"
        f"Your 6-digit verification code is: {otp_code}\n\n"
        f"This code expires in 15 minutes. If you did not request this, please ignore this email.\n\n"
        f"Regards,\nDigitalSofts VisionAttend Security"
    )

    html_body = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #f8fafc; padding: 24px; border-radius: 16px;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px;">
        <h2 style="margin: 0 0 8px 0; color: #0f172a; font-size: 19px;">Password Reset Code</h2>
        <p style="margin: 0 0 20px 0; color: #475569; font-size: 13px; line-height: 1.5;">
          Hello <strong>{username}</strong>, enter the 6-digit verification code below to reset your password:
        </p>

        <div style="background: #fff7ed; border: 1px solid #fed7aa; border-radius: 12px; padding: 18px; text-align: center; margin-bottom: 20px;">
          <span style="font-family: monospace; font-size: 30px; font-weight: 800; letter-spacing: 6px; color: #ea580c;">{otp_code}</span>
        </div>

        <p style="margin: 0; color: #64748b; font-size: 12px;">
          This code is valid for <strong>15 minutes</strong>. If you didn't request a password reset, you can safely ignore this email.
        </p>
      </div>
    </div>
    """
    return send_email(to_email, subject, html_body, text_body)
