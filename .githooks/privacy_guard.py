#!/usr/bin/env python3
"""Fail closed when operational files or credentials are included in Git."""
import subprocess
import sys

BLOCKED_SUFFIXES={".sqlite",".sqlite3",".db",".xlsx",".xls",".xlsm",".ods",".csv",".json",".jsonl",".log",".sql",".bak",".backup",".pem",".key",".crt",".p12",".pfx",".env"}
BLOCKED_PARTS=("/local/","/exports/","/backups/","/secrets/","/ordens de serviço/")
BLOCKED_NAMES={".dev.vars","dev.vars"}
# Source and schema only. Runtime dumps, exports, and credentials stay blocked.
ALLOW_EXACT={"package.json","package-lock.json","tsconfig.json",".dev.vars.example"}
ALLOW_PREFIXES=("migrations/",)

def allowed(path):
    normalized=path.replace("\\","/").lower()
    if normalized in ALLOW_EXACT: return True
    return normalized.startswith(ALLOW_PREFIXES) and normalized.endswith(".sql") and "/../" not in "/"+normalized

def blocked(path):
    normalized=path.replace("\\","/").lower()
    name=normalized.rsplit("/",1)[-1]
    if name in BLOCKED_NAMES or normalized.endswith("/.dev.vars"): return True
    if allowed(normalized): return False
    rooted="/"+normalized
    return any(rooted.endswith(s) for s in BLOCKED_SUFFIXES) or any(part in rooted for part in BLOCKED_PARTS)

def main():
    mode=sys.argv[1] if len(sys.argv)>1 else "staged"
    paths=[]
    if mode=="staged":
        r=subprocess.run(["git","diff","--cached","--name-only","--diff-filter=ACMR"],capture_output=True,text=True)
        if r.returncode: print("Privacy guard could not inspect Git index; refusing commit.",file=sys.stderr);return 1
        paths=r.stdout.splitlines()
    elif mode=="push":
        lines=sys.stdin.read().splitlines()
        commits=[]
        for line in lines:
            fields=line.split()
            if len(fields)<4: continue
            local_sha, remote_sha=fields[1],fields[3]
            if local_sha=="0"*40: continue
            cmd=["git","rev-list",local_sha]
            if remote_sha!="0"*40: cmd.extend(["--not",remote_sha])
            r=subprocess.run(cmd,capture_output=True,text=True)
            if r.returncode: print("Privacy guard could not inspect outgoing history; refusing push.",file=sys.stderr);return 1
            commits.extend(r.stdout.splitlines())
        for commit in commits:
            r=subprocess.run(["git","diff-tree","--root","--no-commit-id","--name-only","-r",commit],capture_output=True,text=True)
            if r.returncode: print("Privacy guard could not inspect outgoing commit; refusing push.",file=sys.stderr);return 1
            paths.extend((commit,p) for p in r.stdout.splitlines())
    else: print("Unknown privacy guard mode.",file=sys.stderr);return 2
    found=[]
    for item in paths:
        path=item[1] if isinstance(item,tuple) else item
        if blocked(path): found.append((item[0],path) if isinstance(item,tuple) else path)
    if found:
        print("Blocked: private operational data or credentials found in Git:",file=sys.stderr)
        for item in found: print("  "+(" ".join(item) if isinstance(item,tuple) else item),file=sys.stderr)
        print("Remove the files from the index/history. Keep runtime data under ignored local/ or exports/.",file=sys.stderr)
        return 1
    return 0

if __name__=="__main__": raise SystemExit(main())
