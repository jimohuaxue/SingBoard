"""Check the installer without touching an existing deployment."""
from pathlib import Path
import sys, subprocess, os, tempfile
with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as d:
    proj='sbtest'+os.urandom(4).hex()
    e=dict(os.environ, SINGBOARD_STATE=d,COMPOSE_PROJECT_NAME=proj, SINGBOARD_PORT='17998')
    state=Path(d)
    (state/'panel.env').write_text('INSTALLED=true\n')
    proc=subprocess.run(['bash','singboard','init'],env=e,capture_output=True)
    assert proc.returncode != 0 and b'already initialized' in proc.stderr, 'installation must reject existing data'
    assert (state/'panel.env').read_text()=='INSTALLED=true\n'
    print('PASS: existing deployment protected')
