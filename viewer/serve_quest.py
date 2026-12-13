"""Serve WebXR or desktop previews over loopback, optionally mapped to one Quest by USB."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
from urllib.parse import urlsplit


def adb(*args):
    return subprocess.run(["adb", *args], check=True, text=True, capture_output=True).stdout


def choose_device(serial):
    connected = {}
    for line in adb("devices", "-l").splitlines()[1:]:
        fields = line.split()
        if len(fields) >= 2 and fields[1] == "device":
            connected[fields[0]] = next(
                (field.split(":", 1)[1] for field in fields if field.startswith("model:")), "Android"
            )
    if serial:
        if serial not in connected:
            raise SystemExit("That headset is unavailable. Check USB and the debugging prompt.")
        return serial
    if not connected:
        raise SystemExit("Connect the Quest over USB and authorize USB debugging first.")
    if len(connected) == 1:
        return next(iter(connected))

    print("Choose the headset you will wear:")
    devices = list(connected)
    for index, device in enumerate(devices, 1):
        print(f"  {index}. {connected[device]}  {device}")
    answer = input("Device number (Enter to exit): ").strip()
    if not answer:
        return None
    if not answer.isdecimal() or not 1 <= int(answer) <= len(devices):
        raise SystemExit("Invalid device number.")
    return devices[int(answer) - 1]


def handler_for(page, u251_page=None, migration_page=None):
    pages = {"/": page, "/index.html": page}
    if u251_page is not None:
        pages["/u251.html"] = u251_page
    if migration_page is not None:
        pages["/migration.html"] = migration_page

    class QuestPreview(BaseHTTPRequestHandler):
        def reply(self, body):
            route = urlsplit(self.path).path
            if route == "/favicon.ico":
                self.send_response(204)
                self.end_headers()
                return
            content = pages.get(route)
            if content is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Permissions-Policy", "xr-spatial-tracking=(self)")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if body:
                self.wfile.write(content)

        def do_GET(self):
            self.reply(body=True)

        def do_HEAD(self):
            self.reply(body=False)

    return QuestPreview


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("page", nargs="?", type=Path, default=Path(__file__).with_name("index.html"))
    parser.add_argument("--serial")
    parser.add_argument("--desktop", action="store_true", help="Start the local server without using ADB")
    parser.add_argument("--port", type=int, default=0, help="Default: select a free loopback port")
    parser.add_argument("--u251-page", type=Path, help="Serve the optional U251 comparison in desktop mode")
    parser.add_argument("--migration-page", type=Path, help="Serve the moving spheroid in desktop mode")
    args = parser.parse_args()
    if args.desktop and args.serial:
        parser.error("--desktop and --serial cannot be combined")
    if (args.u251_page or args.migration_page) and not args.desktop:
        parser.error("Additional pages require --desktop")

    try:
        page = args.page.read_bytes()
        u251_page = args.u251_page.read_bytes() if args.u251_page else None
        migration_page = args.migration_page.read_bytes() if args.migration_page else None
        serial = None if args.desktop else choose_device(args.serial)
        if not args.desktop and serial is None:
            return
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(page, u251_page, migration_page)) as server:
            port = server.server_port
            tcp = f"tcp:{port}"
            if serial:
                adb("-s", serial, "reverse", "--no-rebind", tcp, tcp)
            try:
                print(f"Preview, open in {'Quest Browser' if serial else 'a desktop browser'}: http://localhost:{port}/", flush=True)
                print("Press Ctrl+C to stop the preview.", flush=True)
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                if serial:
                    try:
                        routes = adb("-s", serial, "reverse", "--list")
                        if any(line.split()[-2:] == [tcp, tcp] for line in routes.splitlines()):
                            adb("-s", serial, "reverse", "--remove", tcp)
                    except subprocess.CalledProcessError as error:
                        print(f"USB tunnel cleanup could not be confirmed: {error.stderr.strip()}")
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr.strip() or str(error))
    except FileNotFoundError as error:
        raise SystemExit(f"Preview dependency or file missing: {error.filename}")


if __name__ == "__main__":
    main()
