import os,sqlite3,subprocess,tempfile
from pathlib import Path
with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as temp:
    state=Path(temp)
    (state/'db').mkdir()
    (state/'panel.env').write_text('INSTALLED=true\n')
    (state/'access.txt').write_text('excluded')
    conn=sqlite3.connect(state/'db/database.sqlite')
    conn.execute('PRAGMA journal_mode=wal')
    conn.execute('create table v2_user(id integer)')
    conn.execute('insert into v2_user values (42)');conn.commit()
    r=subprocess.run(['bash','singboard','backup'],env={**os.environ,'SINGBOARD_STATE':temp},capture_output=True,text=True)
    assert r.returncode==0 and len(list(state.glob('backups/*/db/database.sqlite')))==1,'no valid backup'
    f=next(state.glob('backups/*/db/database.sqlite'))
    assert not (f.parent.parent/'access.txt').exists()
    assert (f.parent.parent/'panel.env').read_bytes()==(state/'panel.env').read_bytes()
    assert f.stat().st_mode & 0o077==0
    with sqlite3.connect(f) as b: assert b.execute('select id from v2_user').fetchone()[0]==42
    conn.close()
    print('PASS: consistent SQLite WAL backup incl. panel.env, no initial credentials')
