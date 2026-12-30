// src/sftp/helperCode.ts
// The Python the SFTP app installs as each server's helper hook (see servers.ts). It runs with
// Rossum's `professional_services` library pack, which ships paramiko 3.5.1 (with
// cryptography, bcrypt and PyNaCl; the default pack has no SSH library — both measured
// 2026-11-20), so nothing is installed at run time.
//
// One invocation is one SSH session: connect, check the pinned host key, sign in with the
// hook's secret, run `ops` in order, close. Each op answers on its own, so one failed delete
// does not hide the listing that follows it. A failure is RETURNED as `error`, never raised:
// a raised exception reaches the Console only as Rossum's generic "Hook invocation failed".
// Rossum gives up on an invocation after 30 s, so the connect is capped at CONNECT_TIMEOUT and a
// server that does not answer is reported with the address it would have to allow.
// A Lambda answer and request are capped near 6 MB and base64 adds a third, so file contents
// move in parts of at most CHUNK_BYTES (`download` and `upload` take an `offset`); the Console
// joins them (transfer.ts). A listing with `depth: 1` also lists the folder's subfolders, so the
// Console can open them without another call. `find`, `count`, `survey` and `rmtree` walk a tree,
// and `mkdir` creates a folder; the four walks work to BUDGET_S (20 s, under Rossum's 30) and answer
// with what is left, so the Console continues in a new call.
//
// A change to this string makes every saved helper stale; the app patches a stale hook's code
// before its next call (servers.ts `serverFromHook`, Browser.tsx).
export const HELPER_CODE = String.raw`# SFTP helper for the Rossum SA extension's Console. Installed and updated by the extension.
import base64
import hashlib
import io
import json
import socket
import stat
import time
import urllib.request

import paramiko

CHUNK_BYTES = 3 * 1024 * 1024
MAX_CHILDREN = 25
# Names listed for subfolders, at most: a Lambda answer is capped near 6 MB, ~80 bytes a name.
MAX_CHILD_ENTRIES = 20000
PIPELINE = 64
CONNECT_TIMEOUT = 10
# Rossum stops waiting at 30 s, counted from the call's start; find, count and rmtree stop
# reading this long after the call started and say what is left.
BUDGET_S = 20
MAX_MATCHES = 2000
MAX_UNREACHED = 2000
# Folders of one level read per _listdir_many call; the deadline is also checked between calls.
WALK_BATCH = 256
TOP_ENTRIES = 5
# survey answers a row per folder; its rows, unreached and skipped paths together stay near 4 MB
# of JSON (Lambda caps near 6 MB).
SURVEY_ANSWER_BYTES = 4_000_000


class Unreachable(Exception):
    pass


def _egress_ip():
    try:
        return urllib.request.urlopen("https://checkip.amazonaws.com", timeout=3).read().decode().strip()
    except Exception:
        return None


# CONNECT_TIMEOUT is the budget for ALL of the host's addresses together: a name with three
# addresses would otherwise wait three times as long, past Rossum's 30 s.
def _connect(host, port):
    addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    per_address = max(2.0, CONNECT_TIMEOUT / len(addresses))
    last = None
    for family, kind, proto, _, address in addresses:
        sock = socket.socket(family, kind, proto)
        sock.settimeout(per_address)
        try:
            sock.connect(address)
            sock.settimeout(CONNECT_TIMEOUT)
            return sock
        except OSError as e:
            sock.close()
            last = e
    if isinstance(last, (socket.timeout, TimeoutError)):
        ip = _egress_ip()
        where = (" Rossum connects from " + ip + "; the server may have to allow that address.") if ip else ""
        raise Unreachable(host + ":" + str(port) + " did not answer within " + str(CONNECT_TIMEOUT) + " s." + where)
    raise last


def _message(e):
    return str(e) or type(e).__name__


def _private_key(text):
    for cls in (paramiko.Ed25519Key, paramiko.ECDSAKey, paramiko.RSAKey):
        try:
            return cls.from_private_key(io.StringIO(text))
        except Exception:
            pass
    raise ValueError("The private key could not be read. Use an unencrypted OpenSSH or PEM key.")


def _fingerprint(key):
    digest = base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode().rstrip("=")
    return key.get_name() + " SHA256:" + digest


def _entry(a):
    return {"name": a.filename, "size": a.st_size or 0, "mtime": a.st_mtime or 0,
            "dir": stat.S_ISDIR(a.st_mode or 0)}


def _join(path, name):
    return name if path in ("", ".") else path.rstrip("/") + "/" + name


class _Replies:
    def __init__(self):
        self.got = {}

    def _async_response(self, t, msg, num):
        self.got[num] = (t, msg)


def _reply(sftp, replies, num):
    while num not in replies.got:
        sftp._read_response()
    return replies.got.pop(num)


# Lists several folders at once. paramiko's listdir_attr waits for each READDIR answer before
# sending the next, one round trip per ~100 names; this keeps up to PIPELINE requests in flight
# across all the folders instead, which OpenSSH answers in order. It uses paramiko's internal
# request API (stable across its 2.x and 3.x). Returns, per path, its attributes or the error.
# With a deadline, it stops reading once the deadline passes and returns None for each folder
# whose listing did not finish: such a folder was not read.
def _listdir_many(sftp, paths, deadline=None):
    from paramiko.sftp import CMD_CLOSE, CMD_HANDLE, CMD_OPENDIR, CMD_READDIR, CMD_STATUS
    from paramiko.sftp_attr import SFTPAttributes

    replies = _Replies()
    out = [None] * len(paths)
    opens = [sftp._async_request(replies, CMD_OPENDIR, p) for p in paths]
    handles = {}
    for i, num in enumerate(opens):
        t, msg = _reply(sftp, replies, num)
        if t == CMD_HANDLE:
            handles[i] = msg.get_binary()
            out[i] = []
        else:
            try:
                sftp._convert_status(msg)
                out[i] = IOError("The folder could not be listed.")
            except Exception as e:
                out[i] = e
    pending = []  # (request number, folder index), oldest first
    done = set()
    while len(done) < len(handles) or pending:
        # Fill the request window round-robin, so one large folder does not hold up the others.
        active = [i for i in handles if i not in done]
        while active and len(pending) < PIPELINE:
            for i in active[: PIPELINE - len(pending)]:
                pending.append((sftp._async_request(replies, CMD_READDIR, handles[i]), i))
        num, i = pending.pop(0)
        t, msg = _reply(sftp, replies, num)
        if t == CMD_STATUS:
            done.add(i)
        else:
            for _ in range(msg.get_int()):
                name = msg.get_text()
                msg.get_text()
                attr = SFTPAttributes._from_msg(msg, name)
                if name not in (".", ".."):
                    out[i].append(attr)
        if deadline is not None and time.monotonic() >= deadline and (len(done) < len(handles) or pending):
            for j in handles:
                if j not in done:
                    out[j] = None
            break
    # Replies still in flight are read and dropped while the handles close.
    for num in [sftp._async_request(replies, CMD_CLOSE, h) for h in handles.values()]:
        _reply(sftp, replies, num)
    return out


def _list(sftp, path, depth):
    [first] = _listdir_many(sftp, [path])
    if isinstance(first, Exception):
        raise first
    entries = [_entry(a) for a in first]
    out = {"entries": entries}
    if depth > 0:
        names = [e["name"] for e in entries if e["dir"]][:MAX_CHILDREN]
        children, room = {}, MAX_CHILD_ENTRIES
        for name, attrs in zip(names, _listdir_many(sftp, [_join(path, n) for n in names])):
            # A subfolder that would push the answer past its budget is listed when opened.
            if not isinstance(attrs, Exception) and len(attrs) <= room:
                children[name] = [_entry(a) for a in attrs]
                room -= len(attrs)
        out["children"] = children
    return out


def _part(name):
    return name.startswith(".") and name.endswith(".part")


# Reads folders breadth first, a level at a time in batches of WALK_BATCH folders per
# _listdir_many call, and checks the deadline between batches and between replies. A folder
# whose listing did not finish in time is not read. visit(folder, level, attrs) sees each folder
# read and returns True to stop. Returns the folders not read and how many could not be read;
# with skipped_paths (a list), the folders that could not be read are appended to it.
# A symbolic link is never a folder here: READDIR attributes describe the link itself.
def _walk(sftp, roots, deadline, visit, skipped_paths=None):
    level, skipped = 0, 0
    while roots:
        nxt = []
        for start in range(0, len(roots), WALK_BATCH):
            if time.monotonic() >= deadline:
                return roots[start:] + nxt, skipped
            batch = roots[start:start + WALK_BATCH]
            unread = []
            for i, (folder, attrs) in enumerate(zip(batch, _listdir_many(sftp, batch, deadline))):
                if attrs is None:
                    unread.append(folder)
                    continue
                if isinstance(attrs, Exception):
                    skipped += 1
                    if skipped_paths is not None:
                        skipped_paths.append(folder)
                    continue
                stop = visit(folder, level, attrs)
                nxt += [_join(folder, a.filename) for a in attrs if stat.S_ISDIR(a.st_mode or 0)]
                if stop:
                    return unread + roots[start + i + 1:] + nxt, skipped
            if unread:
                return unread + roots[start + len(batch):] + nxt, skipped
        roots, level = nxt, level + 1
    return roots, skipped


# lstat, not stat: a link to a folder is not a folder to walk or delete.
def _require_folder(sftp, path):
    if not stat.S_ISDIR(sftp.lstat(path).st_mode or 0):
        raise ValueError(path + " is not a folder.")


# A delete must name a folder below the sign-in folder.
def _deletable(path):
    if not path or path.startswith("/") or any(s in (".", "..") for s in path.split("/")):
        raise ValueError("Refusing to delete " + (repr(path) if path else "an empty path") +
                         ": name a folder below the sign-in folder.")


def _find(sftp, paths, query, deadline):
    query = (query or "").lower()
    if not query:
        raise ValueError("Type something to search for.")
    matches, state = [], {"folders": 0, "names": 0, "truncated": False}

    def visit(folder, level, attrs):
        state["folders"] += 1
        state["names"] += len(attrs)
        for a in attrs:
            if query in a.filename.lower() and not _part(a.filename):
                if len(matches) >= MAX_MATCHES:
                    state["truncated"] = True
                    return True
                matches.append({**_entry(a), "path": _join(folder, a.filename)})
        return False

    left, skipped = _walk(sftp, list(paths), deadline, visit)
    left = [] if state["truncated"] else left
    out = {"matches": matches, "unreached": left[:MAX_UNREACHED], "unreached_total": len(left),
           "skipped": skipped, "folders": state["folders"], "names": state["names"]}
    if state["truncated"]:
        out["truncated"] = True
    return out


def _count(sftp, path, deadline):
    _require_folder(sftp, path)
    totals = {"files": 0, "folders": 0, "bytes": 0, "depth": 0}
    top, owner = {}, {}

    def visit(folder, level, attrs):
        for a in attrs:
            isdir = stat.S_ISDIR(a.st_mode or 0)
            size = a.st_size or 0
            child = _join(folder, a.filename)
            if isdir:
                totals["folders"] += 1
                totals["depth"] = max(totals["depth"], level + 1)
            else:
                totals["files"] += 1
                totals["bytes"] += size
            if level == 0:
                top[a.filename] = {"name": a.filename, "dir": isdir, "files": 0, "size": 0 if isdir else size}
                owner[child] = a.filename
            elif folder in owner:
                owner[child] = owner[folder]
                if not isdir:
                    top[owner[folder]]["files"] += 1
                    top[owner[folder]]["size"] += size
        return False

    left, skipped = _walk(sftp, [path], deadline, visit)
    if skipped and not totals["folders"] and not totals["files"] and not left:
        raise IOError("The folder could not be listed.")
    ordered = sorted(top.values(), key=lambda t: (not t["dir"], t["name"]))[:TOP_ENTRIES]
    return {**totals, "complete": not left and not skipped, "top": ordered}


# One row per folder read: the number and bytes of that folder's own files (not its subfolders').
# The answer's rows, unreached and skipped paths are counted as JSON against one
# SURVEY_ANSWER_BYTES: a folder not yet read counts as its path, a folder read as its row and its
# subfolders' paths. A folder whose row would pass the budget is left unreached, unless it is the
# first, so every call reads at least one folder.
def _size(value):
    return len(json.dumps(value)) + 2


def _survey(sftp, paths, deadline):
    rows, skipped = [], []
    state = {"bytes": sum(_size(p) for p in paths), "back": None, "children": 0}

    def visit(folder, level, attrs):
        row = {"path": folder, "files": 0, "bytes": 0}
        children = 0
        for a in attrs:
            if stat.S_ISDIR(a.st_mode or 0):
                children += _size(_join(folder, a.filename))
                continue
            if _part(a.filename):
                continue
            row["files"] += 1
            row["bytes"] += a.st_size or 0
        grown = state["bytes"] - _size(folder) + _size(row) + children
        if rows and grown > SURVEY_ANSWER_BYTES:
            state["back"] = folder
            state["children"] = sum(1 for a in attrs if stat.S_ISDIR(a.st_mode or 0))
            return True
        rows.append(row)
        state["bytes"] = grown
        return grown > SURVEY_ANSWER_BYTES

    left, _ = _walk(sftp, list(paths), deadline, visit, skipped)
    if state["back"] is not None:
        # _walk queued the folder's subfolders last; the folder itself is read next time.
        left = [state["back"]] + left[:len(left) - state["children"]]
    room = SURVEY_ANSWER_BYTES - sum(_size(r) for r in rows) - sum(_size(p) for p in skipped)
    kept = []
    for p in left:
        room -= _size(p)
        if room < 0:
            break
        kept.append(p)
    return {"rows": rows, "unreached": kept, "unreached_total": len(left), "skipped": skipped}


# Depth first and deleting as it goes, so a re-run after the budget only reads what is left.
# deleted counts the chosen folder too. A child READDIR calls a folder is lstat-ed before it is
# entered, so a server whose READDIR reports a link's target never leads the delete into it.
def _rmtree(sftp, path, deadline):
    _deletable(path)
    _require_folder(sftp, path)
    deleted = 0

    def clear(folder):  # True when folder is empty and removed
        nonlocal deleted
        [attrs] = _listdir_many(sftp, [folder], deadline)
        if attrs is None:
            return False
        if isinstance(attrs, Exception):
            raise attrs
        for a in attrs:
            if time.monotonic() >= deadline:
                return False
            child = _join(folder, a.filename)
            if stat.S_ISDIR(a.st_mode or 0) and stat.S_ISDIR(sftp.lstat(child).st_mode or 0):
                if not clear(child):
                    return False
            else:
                sftp.remove(child)
                deleted += 1
        sftp.rmdir(folder)
        deleted += 1
        return True

    try:
        done = clear(path)
    except Exception as e:
        return {"deleted": deleted, "done": False, "error": _message(e)}
    return {"deleted": deleted, "done": done}


def _run(sftp, op, deadline):
    kind, path = op.get("op"), op.get("path") or "."
    if kind == "list":
        return _list(sftp, path, int(op.get("depth") or 0))
    if kind == "download":
        offset = int(op.get("offset") or 0)
        length = min(int(op.get("length") or CHUNK_BYTES), CHUNK_BYTES)
        size = sftp.stat(path).st_size or 0
        with sftp.open(path, "rb") as f:
            f.seek(offset)
            data = f.read(length)
        return {"data": base64.b64encode(data).decode(), "size": size}
    if kind == "upload":
        data = base64.b64decode(op.get("data") or "")
        if len(data) > CHUNK_BYTES:
            raise ValueError("A part is over 3 MB.")
        offset = int(op.get("offset") or 0)
        with sftp.open(path, "wb" if offset == 0 else "r+b") as f:
            f.seek(offset)
            f.write(data)
        return {}
    if kind == "delete":
        sftp.remove(path)
        return {}
    if kind == "rename":
        if op.get("replace"):
            try:
                sftp.posix_rename(path, op["to"])
                return {}
            except IOError:
                try:
                    sftp.remove(op["to"])
                except IOError:
                    pass
        sftp.rename(path, op["to"])
        return {}
    if kind == "find":
        return _find(sftp, op.get("paths") or ["."], str(op.get("query") or ""), deadline)
    if kind == "survey":
        return _survey(sftp, op.get("paths") or ["."], deadline)
    if kind == "mkdir":
        sftp.mkdir(path)
        return {}
    if kind == "count":
        return _count(sftp, path, deadline)
    if kind == "rmtree":
        return _rmtree(sftp, op.get("path"), deadline)
    raise ValueError("Unknown operation: " + str(kind))


def _answer(**fields):
    return {"messages": [], "operations": [], **fields}


def rossum_hook_request_handler(payload):
    # From the call's start: connect and sign-in use the same 30 s Rossum gives the call.
    deadline = time.monotonic() + BUDGET_S
    settings = payload.get("settings") or {}
    secrets = payload.get("secrets") or {}
    try:
        sock = _connect(settings["host"], int(settings["port"]))
        transport = paramiko.Transport(sock)
        transport.banner_timeout = CONNECT_TIMEOUT
        transport.auth_timeout = CONNECT_TIMEOUT
        try:
            transport.start_client(timeout=CONNECT_TIMEOUT)
            host_key = _fingerprint(transport.get_remote_server_key())
            pinned = settings.get("host_key")
            if pinned and pinned != host_key:
                return _answer(error="The server's host key changed.", host_key=host_key,
                               host_key_changed=True)
            if settings.get("auth") == "key":
                transport.auth_publickey(settings["user"], _private_key(secrets.get("private_key") or ""))
            else:
                transport.auth_password(settings["user"], secrets.get("password") or "")
            sftp = paramiko.SFTPClient.from_transport(transport)
            results = []
            for op in payload.get("ops") or []:
                try:
                    results.append({"ok": True, **_run(sftp, op, deadline)})
                except Exception as e:
                    results.append({"ok": False, "error": _message(e)})
            return _answer(host_key=host_key, results=results)
        finally:
            transport.close()
    except Exception as e:
        return _answer(error=_message(e))
`;
