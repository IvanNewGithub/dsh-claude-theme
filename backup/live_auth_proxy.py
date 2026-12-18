#!/usr/bin/env python3
"""Temporary localhost verification proxy.

Injects a freshly minted local browser-session cookie into requests to the
already-running DSH web server. The cookie is never printed or persisted by
this script. For verification only; the process is stopped after the checks.
"""

import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.parse
from pathlib import Path

import yaml

TARGET_HOST = os.environ.get("DSH_TARGET_HOST", "127.0.0.1:53030")
TARGET_ORIGIN = os.environ.get("DSH_TARGET_ORIGIN", f"http://{TARGET_HOST}")
TARGET_PORT = int(TARGET_HOST.rsplit(":", 1)[1])
LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = int(os.environ.get("DSH_PROXY_PORT", "53173"))
CREDENTIALS = Path(os.environ.get("DSH_CREDENTIALS", str(Path.home() / ".dsh" / ".credentials.yaml")))
MAX_HEADER = 64 * 1024


def b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * ((4 - len(value) % 4) % 4))


def b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def mint_cookie() -> str:
    data = yaml.safe_load(CREDENTIALS.read_text())
    secret = b64decode(data["records"]["client-connection/browser-session"]["payload"]["secret"])
    now = int(time.time() * 1000)
    payload = {
        "version": 1,
        "deviceKind": "desktop",
        "nonce": b64encode(secrets.token_bytes(16)),
        "authority": TARGET_HOST,
        "issuedAt": now,
        "expiresAt": now + 30 * 86_400_000,
        "loginAt": now,
    }
    body = b64encode(json.dumps(payload, separators=(",", ":")).encode())
    signature = b64encode(hmac.new(secret, body.encode(), hashlib.sha256).digest())
    name = "dsh-auth-" + b64encode(hashlib.sha256(TARGET_HOST.encode()).digest())
    return f"{name}=v1.{body}.{signature}"


async def read_headers(reader: asyncio.StreamReader) -> bytes:
    data = await reader.readuntil(b"\r\n\r\n")
    if len(data) > MAX_HEADER:
        raise ValueError("header too large")
    return data


def parse_header_block(block: bytes):
    text = block.decode("iso-8859-1")
    lines = text[:-4].split("\r\n")
    request_line = lines[0]
    headers = []
    for line in lines[1:]:
        if ":" not in line:
            continue
        name, value = line.split(":", 1)
        headers.append((name.strip(), value.lstrip()))
    return request_line, headers


def serialize_header_block(request_line: str, headers) -> bytes:
    lines = [request_line, *(f"{name}: {value}" for name, value in headers), "", ""]
    return "\r\n".join(lines).encode("iso-8859-1")


def rewrite_request(block: bytes, cookie: str):
    request_line, headers = parse_header_block(block)
    upgrade = any(name.lower() == "upgrade" for name, _ in headers)
    had_origin = any(name.lower() == "origin" for name, _ in headers)
    kept = []
    for name, value in headers:
        lower = name.lower()
        if lower in {"host", "cookie", "connection", "origin"}:
            continue
        kept.append((name, value))
    rewritten = [("Host", TARGET_HOST), *kept, ("Cookie", cookie)]
    if had_origin:
        rewritten.append(("Origin", TARGET_ORIGIN))
    if upgrade:
        connection_value = next((value for name, value in headers if name.lower() == "connection"), "Upgrade")
        rewritten.append(("Connection", connection_value))
    else:
        rewritten.append(("Connection", "close"))
    return serialize_header_block(request_line, rewritten), upgrade


async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    try:
        while True:
            chunk = await reader.read(65536)
            if not chunk:
                break
            writer.write(chunk)
            await writer.drain()
    except (asyncio.IncompleteReadError, ConnectionError, BrokenPipeError):
        pass
    finally:
        try:
            writer.write_eof()
        except (ConnectionError, RuntimeError):
            pass


async def forward_request(client_reader, client_writer, block, cookie):
    upstream_reader, upstream_writer = await asyncio.open_connection(TARGET_HOST.rsplit(":", 1)[0], TARGET_PORT)
    try:
        rewritten, upgrade = rewrite_request(block, cookie)
        upstream_writer.write(rewritten)
        await upstream_writer.drain()

        _, headers = parse_header_block(block)
        content_length = 0
        for name, value in headers:
            if name.lower() == "content-length":
                try:
                    content_length = int(value)
                except ValueError:
                    content_length = 0
        remaining = content_length
        while remaining > 0:
            chunk = await client_reader.read(min(65536, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            upstream_writer.write(chunk)
            await upstream_writer.drain()

        if upgrade:
            client_task = asyncio.create_task(pipe(client_reader, upstream_writer))
            upstream_task = asyncio.create_task(pipe(upstream_reader, client_writer))
            await asyncio.wait({client_task, upstream_task}, return_when=asyncio.FIRST_COMPLETED)
            for task in (client_task, upstream_task):
                task.cancel()
            await asyncio.gather(client_task, upstream_task, return_exceptions=True)
            return False

        while True:
            chunk = await upstream_reader.read(65536)
            if not chunk:
                break
            client_writer.write(chunk)
            await client_writer.drain()
        return False
    finally:
        upstream_writer.close()
        try:
            await upstream_writer.wait_closed()
        except (ConnectionError, RuntimeError):
            pass


async def save_verify_payload(client_reader, client_writer, block) -> bool:
    request_line, headers = parse_header_block(block)
    parts = request_line.split(" ")
    if len(parts) < 2:
        return False
    method, target = parts[0], parts[1]
    parsed = urllib.parse.urlsplit(target)
    if method != "POST" or parsed.path != "/__verify_save":
        return False
    name = urllib.parse.parse_qs(parsed.query).get("name", [""])[0]
    if not name or any(ch not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-" for ch in name) or name.startswith("."):
        body = b'{"ok":false,"error":"bad name"}'
        status = b"400 Bad Request"
    else:
        length = 0
        for header_name, value in headers:
            if header_name.lower() == "content-length":
                try:
                    length = int(value)
                except ValueError:
                    length = 0
        if length <= 0 or length > 2 * 1024 * 1024:
            body = b'{"ok":false,"error":"bad length"}'
            status = b"400 Bad Request"
        else:
            data = await client_reader.readexactly(length)
            out = Path(__file__).resolve().parent / name
            out.write_bytes(data)
            body = json.dumps({"ok": True, "bytes": len(data), "file": str(out)}, separators=(",", ":")).encode()
            status = b"200 OK"
    response = b"\r\n".join([
        b"HTTP/1.1 " + status,
        b"Content-Type: application/json",
        f"Content-Length: {len(body)}".encode(),
        b"Connection: close",
        b"",
        body,
    ])
    client_writer.write(response)
    await client_writer.drain()
    return True


async def handle_client(client_reader, client_writer, cookie):
    try:
        block = await read_headers(client_reader)
        if not await save_verify_payload(client_reader, client_writer, block):
            await forward_request(client_reader, client_writer, block, cookie)
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, ConnectionError, ValueError):
        pass
    finally:
        client_writer.close()
        try:
            await client_writer.wait_closed()
        except (ConnectionError, RuntimeError):
            pass


async def main():
    cookie = mint_cookie()
    server = await asyncio.start_server(
        lambda reader, writer: handle_client(reader, writer, cookie),
        LISTEN_HOST,
        LISTEN_PORT,
    )
    print(f"listening http://{LISTEN_HOST}:{LISTEN_PORT}", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
