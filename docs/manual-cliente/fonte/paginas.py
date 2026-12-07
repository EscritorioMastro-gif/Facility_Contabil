"""Transforma cada página do PDF em PNG (pra conferir o resultado)."""
import sys, pathlib
import pypdfium2 as pdfium

pdf = pathlib.Path(sys.argv[1])
destino = pathlib.Path(sys.argv[2])
escala = float(sys.argv[3]) if len(sys.argv) > 3 else 1.6
destino.mkdir(parents=True, exist_ok=True)
doc = pdfium.PdfDocument(str(pdf))
for i in range(len(doc)):
    doc[i].render(scale=escala).to_pil().save(destino / f"pg-{i + 1:02d}.png")
print(len(doc), "páginas em", destino)
