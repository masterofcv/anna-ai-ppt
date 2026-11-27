"""Check native editable objects and relationships, not merely that a ZIP exists."""

import json
import posixpath
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}


def verify(spec):
    path = Path(spec["path"])
    deck = spec["deck"]
    with ZipFile(path) as archive:
        assert archive.testzip() is None, "CRC failure"
        names = set(archive.namelist())
        assert "[Content_Types].xml" in names
        for name in names:
            if name.endswith((".xml", ".rels")):
                ET.fromstring(archive.read(name))
            if name.endswith(".rels"):
                base = name.split("/_rels/", 1)[0] if "/_rels/" in name else ""
                for relation in ET.fromstring(archive.read(name)):
                    if relation.get("TargetMode") == "External":
                        continue
                    target = relation.attrib["Target"]
                    target = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(base, target))
                    assert target in names, ("missing relationship target", name, target)
        presentation = ET.fromstring(archive.read("ppt/presentation.xml"))
        ids = presentation.findall("p:sldIdLst/p:sldId", NS)
        assert len(ids) == deck["pageCount"] == 2, "unexpected page count"
        size = presentation.find("p:sldSz", NS)
        expected = (6172200, 10972800) if deck["orientation"] == "portrait" else (10972800, 6172200)
        assert (int(size.attrib["cx"]), int(size.attrib["cy"])) == expected, "wrong aspect ratio"
        relations = ET.fromstring(archive.read("ppt/_rels/presentation.xml.rels"))
        relation_map = {item.attrib["Id"]: item.attrib["Target"] for item in relations}
        text_shapes = 0
        image_objects = 0
        for slide_id, expected_page in zip(ids, deck["slides"]):
            target = relation_map[slide_id.attrib["{" + NS["r"] + "}id"]]
            target = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("ppt", target))
            root = ET.fromstring(archive.read(target))
            shapes = root.findall(".//p:sp", NS)
            native = [shape for shape in shapes if shape.findall(".//a:t", NS)]
            text_shapes += len(native)
            content = "".join(node.text or "" for shape in native for node in shape.findall(".//a:t", NS))
            for text in [expected_page["title"], *expected_page["body"]]:
                for line in text.splitlines():
                    if line:
                        assert line in content, ("missing native editable text", line)
            images = root.findall(".//p:pic", NS)
            image_objects += len(images)
            if expected_page["layout"] == "cover":
                assert len(images) == 1, "cover must have one independent picture"
        assert text_shapes >= 4
        assert image_objects == 1
    return {
        "file": path.name,
        "pages": 2,
        "orientation": deck["orientation"],
        "native_text_shapes": text_shapes,
        "independent_pictures": image_objects,
        "xml_and_relationships": "pass",
        "office_open_and_edit": "not_verified",
    }


if __name__ == "__main__":
    print(json.dumps([verify(spec) for spec in json.load(sys.stdin)], ensure_ascii=False, indent=2))
