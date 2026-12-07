"""Converte as capturas (shots/*.png) em JPEG leve (img/*.jpg) e leva junto o
.json com a posição dos elementos. O PDF usa as de img/.

    python imagens.py [qualidade=86] [escala=0.75]

As capturas saem com o dobro dos pixels da tela; 75% disso ainda dá ~190 dpi
no tamanho em que entram na página, e o PDF fica com a metade do peso."""
import pathlib, shutil, sys
from PIL import Image

aqui = pathlib.Path(__file__).parent
origem, destino = aqui / "shots", aqui / "img"
qualidade = int(sys.argv[1]) if len(sys.argv) > 1 else 86
escala = float(sys.argv[2]) if len(sys.argv) > 2 else 0.75
destino.mkdir(exist_ok=True)
total = 0
for png in sorted(origem.glob("*.png")):
    im = Image.open(png).convert("RGB")
    if escala != 1:
        im = im.resize((round(im.width * escala), round(im.height * escala)), Image.LANCZOS)
    jpg = destino / (png.stem + ".jpg")
    im.save(jpg, "JPEG", quality=qualidade, subsampling=0, optimize=True, progressive=True)
    shutil.copyfile(png.with_suffix(".json"), destino / (png.stem + ".json"))
    total += jpg.stat().st_size
print(f"{len(list(destino.glob('*.jpg')))} imagens em img/ - {total / 1024 / 1024:.1f} MB (qualidade {qualidade}, escala {escala})")
