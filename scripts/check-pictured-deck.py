import sys
import json
import zipfile
import hashlib
import posixpath
import xml.etree.ElementTree as ET

path, hashes_json, orientation = sys.argv[1:]
expected = json.loads(hashes_json)
ns = {'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
      'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
with zipfile.ZipFile(path) as archive:
    assert archive.testzip() is None
    presentation = ET.fromstring(archive.read('ppt/presentation.xml'))
    size = presentation.find('p:sldSz', ns).attrib
    ratio = 16 / 9 if orientation == 'landscape' else 9 / 16
    assert abs(int(size['cx']) / int(size['cy']) - ratio) < 0.00001
    actual = []
    for name in archive.namelist():
        if not name.startswith('ppt/slides/slide') or not name.endswith('.xml'):
            continue
        slide = ET.fromstring(archive.read(name))
        assert slide.findall('.//a:t', ns), 'editable native text required'
        relations = ET.fromstring(archive.read(posixpath.dirname(name) + '/_rels/' + posixpath.basename(name) + '.rels'))
        for picture in slide.findall('.//p:pic', ns):
            rid = picture.find('.//a:blip', ns).attrib['{' + ns['r'] + '}embed']
            target = next(relation.attrib['Target'] for relation in relations if relation.attrib['Id'] == rid)
            resource = posixpath.normpath(posixpath.join(posixpath.dirname(name), target))
            actual.append(hashlib.sha256(archive.read(resource)).hexdigest())
    assert sorted(actual) == sorted(expected), 'inserted picture bytes/count differ from planned assets'
    assert len(set(actual)) == len(actual), 'duplicate pictures cannot satisfy quantity'
print(json.dumps({'pictures': len(actual), 'distinctAssets': len(set(actual)), 'nativeText': True, 'orientation': orientation}))
