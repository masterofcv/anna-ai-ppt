"""Inspect actual browser downloads, including exact picture bytes and editable text."""
import hashlib
from pathlib import PurePosixPath
import posixpath
import sys
import zipfile
import xml.etree.ElementTree as ET

path, expected_hash, orientation, *dimensions = sys.argv[1:]
image_ratio = int(dimensions[0]) / int(dimensions[1]) if dimensions else 480 / 288
ns = {'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
      'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
with zipfile.ZipFile(path) as archive:
    assert archive.testzip() is None
    root = ET.fromstring(archive.read('ppt/presentation.xml'))
    assert len(root.find('p:sldIdLst', ns)) == 2
    size = root.find('p:sldSz', ns).attrib
    assert (int(size['cx']) > int(size['cy'])) == (orientation == 'landscape')
    ratio = 16 / 9 if orientation == 'landscape' else 9 / 16
    assert abs(int(size['cx']) / int(size['cy']) - ratio) < 0.00001
    pictures = 0
    for name in archive.namelist():
        if not name.startswith('ppt/slides/slide') or not name.endswith('.xml'):
            continue
        slide = ET.fromstring(archive.read(name))
        assert slide.findall('.//a:t', ns), 'text must remain native'
        for picture in slide.findall('.//p:pic', ns):
            pictures += 1
            bounds = picture.find('.//a:xfrm/a:ext', ns).attrib
            assert abs(int(bounds['cx']) / int(bounds['cy']) - image_ratio) < 0.00001
            relationship_id = picture.find('.//a:blip', ns).attrib['{' + ns['r'] + '}embed']
            relationships = ET.fromstring(archive.read('ppt/slides/_rels/' + PurePosixPath(name).name + '.rels'))
            target = next(item.attrib['Target'] for item in relationships if item.attrib['Id'] == relationship_id)
            resource = posixpath.normpath(posixpath.join('ppt/slides', target))
            assert hashlib.sha256(archive.read(resource)).hexdigest() == expected_hash
    assert pictures == 1
print('PPTX picture bytes, independent object, orientation and native text passed')
