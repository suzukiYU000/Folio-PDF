"""Bundle the offline app with its corresponding source, notices and examples."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

base = Path(__file__).resolve().parent
folder = 'Folio PDF/'
tmp = base/'tmp'
tmp.mkdir(exist_ok=True)
target = tmp/'Folio-PDF.zip'
source = ['package.json','package-lock.json','build.mjs','package.py','tsconfig.json','.gitignore','LICENSE','README.md','AI_GUIDE.md',
          'AGENTS.md','setup_folio.py','make_release.py','.gitattributes','src-tauri/Cargo.toml','src-tauri/Cargo.lock',
          'src-tauri/build.rs','src-tauri/tauri.conf.json']
extras=['Folio-Codex.mjs','Folio-Codex.cmd','Folio-Codex.command','Folio-Guide.html']
with ZipFile(target,'w',ZIP_DEFLATED,compresslevel=6) as bundle:
    def add(path, name):
        bundle.write(base/path, folder+name)
    add('dist/Folio.html','Folio.html')
    add('dist/folio.mjs','folio.mjs')
    for name in extras:
        add('dist/'+name,name)
    add('AI_GUIDE.md','AI_GUIDE.md')
    add('cli/sample.json','sample.json')
    add('assets/sample.pdf','sample.pdf')
    add('LICENSE','LICENSE')
    guide = (base/'README.md').read_text('utf-8')
    guide = guide.replace('(dist/Folio.html)','(Folio.html)').replace('(dist/Folio-Guide.html)','(Folio-Guide.html)').replace('(assets/README.md)','(source/assets/README.md)').replace('(LICENSE)','(source/LICENSE)')
    for link in ['docs/AI_SETUP.md','docs/DESKTOP.md','docs/MCP.md','AGENTS.md','assets/guide/workspace.png']:
        guide=guide.replace('(' + link + ')','(source/' + link + ')')
    guide=guide.replace('(docs/DESKTOP.md#','(source/docs/DESKTOP.md#')
    bundle.writestr(folder+'使い方.md',guide)
    for name in source:
        add(name,'source/'+name)
    for directory in ['src','tests','assets','cli','docs','src-tauri/src','src-tauri/icons','src-tauri/capabilities']:
        for file in sorted((base/directory).rglob('*')):
            if file.is_file() and '__pycache__' not in file.parts:
                add(file,'source/'+file.relative_to(base).as_posix())
with ZipFile(target) as bundle:
    assert bundle.testzip() is None
    assert bundle.read(folder+'Folio.html') == (base/'dist/Folio.html').read_bytes()
    assert bundle.read(folder+'folio.mjs') == (base/'dist/folio.mjs').read_bytes()
    for name in extras:
        assert bundle.read(folder+name) == (base/'dist'/name).read_bytes()
    print(f'{len(bundle.namelist())} files, {target.stat().st_size/2**20:.1f} MiB')
target.replace(base/'dist/Folio-PDF.zip')
