export const LEMMATA_HELPER = String.raw`
import atexit as _atexit
import datetime as _dt
import hashlib as _hashlib
import json as _json
import os as _os
import pickle as _pickle
import re as _re
import sys as _sys

ROOT = _os.environ.get("LEMMATA_PROJECT_DIR") or _os.getcwd()
CARD = _os.environ.get("LEMMATA_CARD_ID") or "scratch"
SOURCE_HASH = _os.environ.get("LEMMATA_SOURCE_HASH", "")
_OUT = _os.environ.get("LEMMATA_OUT")
_PARAMS = _json.loads(_os.environ.get("LEMMATA_PARAMS") or "{}")
ARTIFACTS = _os.path.join(ROOT, "artifacts")
_NAME = _re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")

_report = {"saved": [], "loaded": [], "verified": [], "checkpoint": {"resumed": False, "saved": 0}}


def params():
    return dict(_PARAMS)


def _write(path, data):
    _os.makedirs(_os.path.dirname(path), exist_ok=True)
    tmp = "%s.%d.tmp" % (path, _os.getpid())
    with open(tmp, "wb") as f:
        f.write(data)
    _os.replace(tmp, path)


def _checkpoint_path(key=None):
    scope = _json.dumps([SOURCE_HASH, _PARAMS, key], sort_keys=True, default=str)
    digest = _hashlib.sha1(scope.encode()).hexdigest()[:16]
    return _os.path.join(ROOT, ".lemmata", "checkpoints", CARD, digest + ".pkl")


def checkpoint(state, key=None):
    _write(_checkpoint_path(key), _pickle.dumps(state, protocol=_pickle.HIGHEST_PROTOCOL))
    _report["checkpoint"]["saved"] += 1


def resume(default=None, key=None):
    path = _checkpoint_path(key)
    if not _os.path.exists(path):
        return default
    with open(path, "rb") as f:
        state = _pickle.load(f)
    _report["checkpoint"]["resumed"] = True
    print("lemmata: resumed from checkpoint", file=_sys.stderr)
    return state


def clear_checkpoint(key=None):
    try:
        _os.remove(_checkpoint_path(key))
    except FileNotFoundError:
        pass


def _manifest_path(name):
    if not _NAME.match(name):
        raise ValueError("artifact names use letters, digits, _, . and -: %r" % name)
    return _os.path.join(ARTIFACTS, name + ".json")


def _manifest(name):
    path = _manifest_path(name)
    if not _os.path.exists(path):
        raise FileNotFoundError(
            "no artifact %r: list_artifacts shows the saved ones, or run the card that saves it" % name
        )
    with open(path) as f:
        return _json.load(f)


_FORMATS = {"pickle": ".pkl", "json": ".json", "raw": ".bin"}


def _encode(obj, format):
    if format == "pickle":
        return _pickle.dumps(obj, protocol=_pickle.HIGHEST_PROTOCOL), {}
    if format == "json":
        try:
            text = _json.dumps(obj, allow_nan=False, separators=(",", ":"))
        except (TypeError, ValueError) as error:
            raise ValueError("format='json' takes dicts, lists, str, int, float, bool and None: %s" % error) from None
        return text.encode(), {}
    if isinstance(obj, str):
        raise TypeError("format='raw' takes bytes or an array, not str; encode it first")
    if hasattr(obj, "dtype") and hasattr(obj, "tobytes"):
        return obj.tobytes(), {"dtype": str(obj.dtype), "shape": list(obj.shape)}
    return bytes(memoryview(obj)), {}


def _decode(data, manifest):
    format = manifest.get("format", "pickle")
    if format == "json":
        return _json.loads(data)
    if format == "raw":
        if manifest.get("dtype"):
            try:
                import numpy as _np
            except ImportError:
                return data
            return _np.frombuffer(data, dtype=manifest["dtype"]).reshape(tuple(manifest.get("shape", [-1]))).copy()
        return data
    return _pickle.loads(data)


def save(name, obj, note=None, format="pickle"):
    if format not in _FORMATS:
        raise ValueError("format is one of %s, not %r" % (", ".join(_FORMATS), format))
    data, extra = _encode(obj, format)
    digest = _hashlib.sha256(data).hexdigest()
    folder = _os.path.join(ARTIFACTS, name)
    path = _manifest_path(name)
    file = _os.path.join(folder, digest[:16] + _FORMATS[format])
    if not _os.path.exists(file):
        _write(file, data)
    manifest = {
        "name": name,
        "hash": digest,
        "file": _os.path.relpath(file, ARTIFACTS),
        "format": format,
        "bytes": len(data),
        "producer": CARD,
        "sourceHash": SOURCE_HASH,
        "params": _PARAMS,
        "inputs": [dict(item) for item in _report["loaded"]],
        "note": note,
        "language": "python",
        "python": _sys.version.split()[0],
        "createdAt": _dt.datetime.now(_dt.timezone.utc).isoformat(),
        "verified": None,
    }
    manifest.update(extra)
    _write(path, _json.dumps(manifest, indent=2).encode())
    for other in _os.listdir(folder):
        stale = _os.path.join(folder, other)
        if _os.path.splitext(other)[1] in (".pkl", ".json", ".bin") and stale != file:
            try:
                _os.remove(stale)
            except OSError:
                pass
    _report["saved"].append({"name": name, "hash": digest})
    return digest


def load(name):
    manifest = _manifest(name)
    with open(_os.path.join(ARTIFACTS, manifest["file"]), "rb") as f:
        data = f.read()
    if _hashlib.sha256(data).hexdigest() != manifest["hash"]:
        raise ValueError("artifact %r is corrupted: its data no longer matches its hash" % name)
    if not any(item["name"] == name for item in _report["loaded"]):
        _report["loaded"].append({"name": name, "hash": manifest["hash"]})
    return _decode(data, manifest)


def info(name):
    return _manifest(name)


def verify(name):
    manifest = _manifest(name)
    _report["verified"].append({"name": name, "hash": manifest["hash"]})


def _flush():
    if not _OUT:
        return
    try:
        with open(_os.path.join(_OUT, "lemmata-run.json"), "w") as f:
            _json.dump(_report, f)
    except OSError:
        pass


_atexit.register(_flush)
`;
