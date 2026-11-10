"""Genera los SVG de la web temporal a partir de logo-oficial.jpg.

Uso, desde la raíz del repositorio: python3 docs/marca/vectorizar.py
Requiere potrace, Pillow y numpy (instalación en docs/marca/README.md).
"""

import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'docs/marca/logo-oficial.jpg'
LOGO_OUT = ROOT / 'inventario-temporal/public/img/logo.svg'
FAVICON_OUT = ROOT / 'inventario-temporal/public/favicon.svg'
TOKENS = ROOT / 'inventario-temporal/public/css/tokens.css'

UPSCALE = 3
# Unidades del SVG por píxel del JPG: medio píxel de precisión basta para el tamaño en que se muestra.
UNITS_PER_PX = 2
# Recorte del isotipo (herradura con la vaca), en píxeles del JPG: x0, y0, x1, y1.
ISOTYPE_CLIP = (318, -4, 962, 672)
FAVICON_PADDING = 20
FAVICON_RADIUS = 110


def read_paper(tokens_css):
    """El crema del favicon sale de --color-paper, para que siga a la paleta de la web."""
    match = re.search(r'--color-paper:\s*(#[0-9a-fA-F]{6})\s*;', tokens_css)
    if not match:
        raise ValueError('tokens.css no define --color-paper con un color #rrggbb')
    return match.group(1).lower()


def trace_layers(image):
    import numpy as np
    from PIL import Image, ImageFilter

    width, height = image.size
    big = image.resize((width * UPSCALE, height * UPSCALE), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.2))
    rgb = np.asarray(big).astype(int)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    ink = (r + g + b) / 3 < 150
    red = ink & (r - (g + b) / 2 > 28)
    masks = [(ink & ~red, '#000000'), (red & (r >= 105), '#902310'), (red & (r < 105), '#4a0a05')]
    layers = []
    with tempfile.TemporaryDirectory() as tmp:
        for i, (mask, color) in enumerate(masks):
            pbm, svg = Path(tmp, f'{i}.pbm'), Path(tmp, f'{i}.svg')
            Image.fromarray(np.where(mask, 0, 255).astype('uint8')).save(pbm)
            subprocess.run(
                ['potrace', str(pbm), '-s', '-o', str(svg), '-t', '6', '-a', '1.0', '-O', '0.4', '--flat'], check=True
            )
            d = ' '.join(re.findall(r' d="([^"]+)"', svg.read_text(), re.S))
            layers.append((color, parse_path(d)))
    return layers


def parse_path(d):
    """Subtrazos de potrace (M, C, L, Z absolutos o relativos) en coordenadas absolutas."""
    tokens = re.findall(r'[MmCcLlZz]|-?\d+(?:\.\d+)?', d)
    subpaths, current = [], None
    x = y = start_x = start_y = 0.0
    i, command = 0, None
    while i < len(tokens):
        if tokens[i].isalpha():
            command = tokens[i]
            i += 1
            if command in 'Zz':
                x, y = start_x, start_y
                continue
        rel = command.islower()
        if command in 'Mm':
            x, y = float(tokens[i]) + (x if rel else 0), float(tokens[i + 1]) + (y if rel else 0)
            current = {'start': (x, y), 'segments': []}
            subpaths.append(current)
            start_x, start_y = x, y
            i += 2
            command = 'l' if rel else 'L'
        elif command in 'Cc':
            values = [float(t) for t in tokens[i : i + 6]]
            points = [(values[k] + (x if rel else 0), values[k + 1] + (y if rel else 0)) for k in (0, 2, 4)]
            current['segments'].append(('c', points))
            x, y = points[-1]
            i += 6
        else:
            x, y = float(tokens[i]) + (x if rel else 0), float(tokens[i + 1]) + (y if rel else 0)
            current['segments'].append(('l', [(x, y)]))
            i += 2
    return subpaths


def to_pixels(point, height):
    # potrace dibuja con el eje y hacia arriba, a 10 unidades por píxel de la imagen ampliada.
    scale = 1 / (10 * UPSCALE)
    return point[0] * scale, height - point[1] * scale


def bounding_box(subpath, height):
    points = [subpath['start']] + [p for _, pts in subpath['segments'] for p in pts]
    xs, ys = zip(*(to_pixels(p, height) for p in points))
    return min(xs), min(ys), max(xs), max(ys)


def path_data(subpaths, height):
    """Redondea en absoluto y escribe en relativo, para que el error no se acumule."""

    def units(point):
        px, py = to_pixels(point, height)
        return round(px * UNITS_PER_PX), round(py * UNITS_PER_PX)

    out = []
    for subpath in subpaths:
        x, y = units(subpath['start'])
        parts, last = [f'M{x} {y}'], None
        for kind, points in subpath['segments']:
            rounded = [units(p) for p in points]
            deltas = [v for px, py in rounded for v in (px - x, py - y)]
            if kind == 'l' and deltas == [0, 0]:
                continue
            body = ''
            for v in deltas:
                body += str(v) if v < 0 or not body else f' {v}'
            separator = kind if kind != last else ('' if body.startswith('-') else ' ')
            parts.append(separator + body)
            last = kind
            x, y = rounded[-1]
        out.append(''.join(parts) + 'z')
    return ''.join(out)


def outside(box, clip):
    return box[2] < clip[0] or box[0] > clip[2] or box[3] < clip[1] or box[1] > clip[3]


def build_logo(layers, width, height):
    paths = ''.join(f'<path fill="{color}" d="{path_data(subs, height)}"/>' for color, subs in layers)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width * UNITS_PER_PX} {height * UNITS_PER_PX}">'
        f'<title>Veterinaria Castro</title>{paths}</svg>\n'
    )


def build_favicon(layers, height, paper):
    """Capa negra recortada a la herradura, sobre un cuadrado crema para que se vea en pestañas oscuras."""
    k = UNITS_PER_PX
    x0, y0, x1, y1 = ISOTYPE_CLIP
    black = [s for s in layers[0][1] if not outside(bounding_box(s, height), ISOTYPE_CLIP)]
    side = (y1 - y0 + 2 * FAVICON_PADDING) * k
    left, top = (x0 + x1) // 2 * k - side // 2, (y0 - FAVICON_PADDING) * k
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{left} {top} {side} {side}">'
        f'<rect x="{left}" y="{top}" width="{side}" height="{side}" rx="{FAVICON_RADIUS * k}" fill="{paper}"/>'
        f'<clipPath id="c"><rect x="{x0 * k}" y="{y0 * k}" width="{(x1 - x0) * k}" height="{(y1 - y0) * k}"/></clipPath>'
        f'<g clip-path="url(#c)"><path fill="#000000" d="{path_data(black, height)}"/></g></svg>\n'
    )


def main():
    if shutil.which('potrace') is None:
        sys.exit('Falta potrace. En Ubuntu: sudo apt install potrace. En macOS: brew install potrace.')
    try:
        from PIL import Image
        import numpy  # noqa: F401
    except ImportError:
        sys.exit('Faltan Pillow o numpy. Instalarlos en un entorno virtual como indica docs/marca/README.md.')
    paper = read_paper(TOKENS.read_text())
    image = Image.open(SOURCE).convert('RGB')
    width, height = image.size
    layers = trace_layers(image)
    LOGO_OUT.parent.mkdir(parents=True, exist_ok=True)
    LOGO_OUT.write_text(build_logo(layers, width, height))
    FAVICON_OUT.write_text(build_favicon(layers, height, paper))
    for path in (LOGO_OUT, FAVICON_OUT):
        print(path.relative_to(ROOT), path.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
