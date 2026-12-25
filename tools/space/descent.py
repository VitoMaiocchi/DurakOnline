"""Packs the descent's pictures for tools/space/landing-test.html (ROADMAP step B4). Build tool; writes raw/descent/.

    python3 -I tools/space/descent.py      (after `blender.py -- landing`)

The page draws them with WebGL, and a page opened from a file may only hand WebGL pictures that are inside a script.
"""
import base64
import io
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE / "raw/descent"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    lines = ["// made by tools/space/descent.py", "const TEXTURES = {"]
    for name in ["near", "sky"]:
        data = io.BytesIO()
        Image.open(HERE / f"raw/blender/landing/{name}.png").convert("RGB").save(data, "JPEG", quality=87)
        lines.append(f"  {name}: 'data:image/jpeg;base64,{base64.b64encode(data.getvalue()).decode()}',")
        print(name, len(data.getvalue()) // 1000, "KB")
    (OUT / "textures.js").write_text("\n".join(lines + ["};", ""]))


if __name__ == "__main__":
    main()
