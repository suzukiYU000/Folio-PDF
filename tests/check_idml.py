"""Validate exported ZIPs after the offline browser tests. Uses Python 3.10+."""
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_STORED
import sys

def inspect(path):
    with ZipFile(path) as package:
        assert package.testzip() is None
        assert package.read('Proof.pdf').startswith(b'%PDF-')
        with ZipFile(BytesIO(package.read('Layout.idml'))) as doc:
            assert doc.testzip() is None
            first = doc.infolist()[0]
            assert (first.filename, first.compress_type, first.extra) == ('mimetype', ZIP_STORED, b'')
            assert doc.read('mimetype') == b'application/vnd.adobe.indesign-idml-package'
            xml = {f: ET.fromstring(doc.read(f)) for f in doc.namelist() if f.endswith('.xml')}
            container = xml['META-INF/container.xml']
            assert container.find('.//{*}rootfile').get('full-path') == 'designmap.xml'
            design = xml['designmap.xml']
            for node in design.findall('./*[@src]'):
                assert node.get('src') in xml
            ids, counts = {}, {}
            for tree in xml.values():
                for node in tree.iter():
                    if 'Self' in node.attrib:
                        key = node.get('Self')
                        assert key not in ids, key
                        ids[key] = node
                        counts[node.tag] = counts.get(node.tag, 0) + 1
            assert sorted(design.get('StoryList').split()) == sorted(k for k,n in ids.items() if n.tag=='Story')
            for key, node in ids.items():
                for att in ['ParentStory', 'ItemLayer', 'FillColor', 'ActiveLayer']:
                    if att in node.attrib:
                        assert node.get(att) in ids
                for att, other in [('NextTextFrame','PreviousTextFrame'), ('PreviousTextFrame','NextTextFrame')]:
                    dest = node.get(att, 'n')
                    if dest != 'n':
                        assert ids[dest].get(other) == key
                        assert ids[dest].get('ParentStory') == node.get('ParentStory')
                if node.tag == 'Link':
                    assert node.get('LinkResourceURI').removeprefix('file:') in package.namelist()
                if node.tag in ('TextFrame','Rectangle'):
                    assert len(node.findall('.//PathPointType')) == 4
            assert counts['Page'] == counts['Spread']
            if Path(path).name == 'thread.zip':
                assert counts['Page'] == 2 and counts['TextFrame'] == counts['Story'] + 1
                assert any('終わりの言葉。追記。' in (node.text or '') for t in xml.values() for node in t.iter('Content'))
            print(path, counts)

if __name__ == '__main__':
    for filename in sys.argv[1:] or ['tmp/pdfs/thread.zip','tmp/pdfs/magazine-test.zip']:
        inspect(filename)
