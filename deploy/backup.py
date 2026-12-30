"""Consistent private backup of the SQLite deployment, not an archive of plugins."""
from datetime import datetime, timezone
from pathlib import Path
import os, sqlite3, tempfile

os.umask(0o077)
state=Path(os.environ['SINGBOARD_STATE'])
folder=state/'backups'
folder.mkdir(mode=0o700,exist_ok=True)
if folder.is_symlink(): raise SystemExit('Symlinked backup root not allowed')
with tempfile.TemporaryDirectory(prefix='.pending-',dir=folder) as tmp:
    stage=Path(tmp)
    (stage/'db').mkdir(mode=0o700)
    with sqlite3.connect((state/'db/database.sqlite').as_uri()+'?mode=ro',uri=True) as source, \
            sqlite3.connect(stage/'db/database.sqlite') as dest:
        source.backup(dest, pages=256)
        if dest.execute('PRAGMA integrity_check').fetchall()!=[('ok',)]: raise SystemExit('Integrity check failed')
        dest.execute('select id from v2_user limit 1')
    source.close();dest.close()
    (stage/'panel.env').write_bytes((state/'panel.env').read_bytes())
    final=folder/datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
    stage.rename(final)
    print(final)
