"""Initiate a single-node replica set (idempotent) and wait for PRIMARY.

Used by scripts/dev.sh (local mongod) and CI (mongo service). A replica set,
even of one node, gives the same semantics as Atlas: transactions and change
streams work.

    uv run --project api python scripts/mongo_rs_init.py <uri> <host:port as members see it>
"""

import sys
import time

from pymongo import MongoClient
from pymongo.errors import OperationFailure, PyMongoError


def main() -> int:
    uri = sys.argv[1] if len(sys.argv) > 1 else "mongodb://127.0.0.1:27019/?directConnection=true"
    member = sys.argv[2] if len(sys.argv) > 2 else "127.0.0.1:27019"
    client: MongoClient[dict[str, object]] = MongoClient(uri, serverSelectionTimeoutMS=2000)

    deadline = time.monotonic() + 60
    while True:
        try:
            client.admin.command("ping")
            break
        except PyMongoError:
            if time.monotonic() > deadline:
                print(f"mongo not reachable at {uri}", file=sys.stderr)
                return 1
            time.sleep(0.5)

    try:
        status = client.admin.command("replSetGetStatus")
        print(f"replica set {status['set']} already initiated")
    except OperationFailure as exc:
        if exc.code == 94:  # NotYetInitialized
            client.admin.command("replSetInitiate", {"_id": "rs0", "members": [{"_id": 0, "host": member}]})
            print(f"initiated replica set rs0 with {member}")
        elif exc.code == 76:  # NoReplicationEnabled: standalone mongod, nothing to do
            print("mongod is standalone (no --replSet); skipping")
            return 0
        else:
            raise

    while time.monotonic() < deadline:
        if client.admin.command("hello").get("isWritablePrimary"):
            return 0
        time.sleep(0.5)
    print("replica set did not elect a primary in time", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
