#!/usr/bin/env python3
"""Seat order for ranked games booked before Durak Ranked kept it.

Durak Ranked's seat statistics (public.my_seat_stats, migration 202612120001_online_seats.sql)
need the seat order of every online game. New games send it with the result; for older games it
is only in this server's replays: a ranked replay is named after its game reference and lists the
players in seat order under their Durak Ranked usernames.

This script reads the replay folder and prints one SQL statement per finished ranked game. Paste
the output into the Supabase SQL editor of Durak Ranked. Every statement returns true when the
seats were set and false when the game was skipped (it is not booked, already has seats, or a
player has renamed their account since). It only reads the replays and changes nothing here.

Usage: python3 deploy/backfill_seats.py /path/to/replays > seats.sql
       (the folder is DURAK_REPLAY_DIR of the server)
"""
import json
import re
import sys
from pathlib import Path

REPLAY_NAME = re.compile(r"^[0-9a-f]{32}\.json$")
USERNAME = re.compile(r"^[A-Za-z0-9_]{3,22}$")  # Durak Ranked rule, so no quoting problems


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: python3 deploy/backfill_seats.py /path/to/replays > seats.sql", file=sys.stderr)
        return 2
    folder = Path(sys.argv[1])
    if not folder.is_dir():
        print(f"not a folder: {folder}", file=sys.stderr)
        return 2

    found = skipped = 0
    rows = []
    for path in sorted(folder.iterdir()):
        if not REPLAY_NAME.match(path.name):
            continue
        try:
            replay = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            skipped += 1
            continue
        # only finished ranked games with a durak were booked
        if not replay.get("ranked") or "ended_at" not in replay or not replay.get("durak"):
            continue
        names = [p.get("name", "") for p in replay.get("players", [])]
        ref = replay.get("id", "")
        if not REPLAY_NAME.match(f"{ref}.json") or not 3 <= len(names) <= 6 \
                or not all(USERNAME.match(n) for n in names):
            skipped += 1
            continue
        found += 1
        quoted = ", ".join("'%s'" % n for n in names)
        rows.append(f"  ('{ref}', array[{quoted}]::text[])")

    if not rows:
        print("-- no ranked games found", file=sys.stderr)
        return 1
    print("-- seat order of ranked games from Durak Online's replays (deploy/backfill_seats.py)")
    print("select g.ref, private.backfill_online_seats(g.ref, g.names) as seats_set from (values")
    print(",\n".join(rows))
    print(") as g(ref, names);")
    print(f"{found} ranked games, {skipped} replays skipped", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
