"""Start the local WPPConnect service and configure one DeskKit test recipient."""

import argparse
import json
import re
import secrets
import subprocess
import time
from tempfile import NamedTemporaryFile
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent
ENV_FILE = ROOT / ".env"
BASE_URL = "http://127.0.0.1:21465"
LOCAL_HTTP = build_opener(ProxyHandler({}))


def read_settings():
    return ENV_FILE.read_text() if ENV_FILE.is_file() else ""


def get_value(settings, name):
    match = re.search(rf"(?m)^{name}=(.*)$", settings)
    return match[1].strip().strip("'\"") if match else ""


def save_values(updates):
    settings = read_settings()
    for name, value in updates.items():
        pattern = rf"(?m)^{name}=.*$"
        line = f"{name}='{value}'"
        if re.search(pattern, settings):
            settings = re.sub(pattern, lambda _: line, settings)
        else:
            settings = f"{settings.rstrip()}\n{line}\n".lstrip("\n")
    with NamedTemporaryFile(mode="w", dir=ENV_FILE.parent, delete=False) as staged:
        staged.write(settings)
    temporary = Path(staged.name)
    try:
        temporary.replace(ENV_FILE)
    finally:
        temporary.unlink(missing_ok=True)


def wait_for_server():
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        try:
            with LOCAL_HTTP.open(f"{BASE_URL}/healthz", timeout=3):
                return
        except (URLError, TimeoutError):
            time.sleep(2)
    raise SystemExit("WPPConnect did not start. Check: docker compose logs wppconnect")


def session_token(session):
    key = get_value(read_settings(), "DESKKIT_WPP_SECRET_KEY")
    request = Request(
        f"{BASE_URL}/api/manager/sessions/{session}/token",
        method="POST",
        headers={"Authorization": f"Bearer {key}"},
    )
    try:
        with LOCAL_HTTP.open(request, timeout=10) as response:
            token = json.load(response).get("token")
    except (URLError, TimeoutError, ValueError):
        raise SystemExit("Could not get the DeskKit session token. Check: docker compose logs wppconnect") from None
    if not isinstance(token, str) or not re.fullmatch(r"[a-zA-Z0-9.$_/-]+", token):
        raise SystemExit("WPPConnect did not return a usable session token.")
    return token


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phone", help="WhatsApp test recipient in +968XXXXXXXX format")
    parser.add_argument("--session", help="Exact WPPConnect session name, including capitalization")
    args = parser.parse_args()
    session = args.session or get_value(read_settings(), "DESKKIT_WPP_SESSION") or "deskkit"
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}", session):
        parser.error("Enter a valid WPPConnect session name.")
    if not re.fullmatch(r"\+968[0-9]{8}", args.phone):
        parser.error("Enter +968 followed by exactly eight digits.")
    if not get_value(read_settings(), "MSSQL_SA_PASSWORD"):
        raise SystemExit("Set the SQL Server password in the project's .env before setup.")

    key = get_value(read_settings(), "DESKKIT_WPP_SECRET_KEY")
    if not key or key == "THISISMYSECURETOKEN":
        key = secrets.token_hex(24)

    save_values({"DESKKIT_WPP_SECRET_KEY": key, "DESKKIT_WPP_TEST_PHONE": args.phone})
    try:
        subprocess.run(["docker", "compose", "up", "-d", "wppconnect"], cwd=ROOT, check=True)
    except (FileNotFoundError, subprocess.CalledProcessError):
        raise SystemExit("Could not start WPPConnect. Check Docker Desktop and rerun setup.") from None
    wait_for_server()
    save_values({"DESKKIT_WPP_SESSION": session, "DESKKIT_WPP_SESSION_TOKEN": session_token(session)})
    print(f"Open {BASE_URL}/manager/ and pair the {session} session using Linked devices.")


if __name__ == "__main__":
    main()
