"""Pruebas de vectorizar.py que no necesitan potrace, Pillow ni numpy.

Uso, desde la raíz del repositorio: python3 -m unittest discover -s docs/marca
"""

import re
import unittest
from pathlib import Path
from unittest import mock

import vectorizar as v

HEIGHT = 10
# potrace dibuja con y hacia arriba, a 10 * UPSCALE unidades por píxel del JPG.
SCALE = 10 * v.UPSCALE


def potrace_point(px, py):
    return px * SCALE, (HEIGHT - py) * SCALE


class ParsePathTest(unittest.TestCase):
    def test_relative_commands_become_absolute(self):
        subpaths = v.parse_path('M10 20 l5 0 c1 1 2 2 3 3 z m100 0 l1 1')
        self.assertEqual(len(subpaths), 2)
        first, second = subpaths
        self.assertEqual(first['start'], (10.0, 20.0))
        self.assertEqual(first['segments'][0], ('l', [(15.0, 20.0)]))
        self.assertEqual(first['segments'][1], ('c', [(16.0, 21.0), (17.0, 22.0), (18.0, 23.0)]))
        # Después de z el punto actual vuelve al inicio del subtrazo.
        self.assertEqual(second['start'], (110.0, 20.0))
        self.assertEqual(second['segments'][0], ('l', [(111.0, 21.0)]))

    def test_absolute_commands_and_implicit_lineto(self):
        subpaths = v.parse_path('M0 0 10 0 10 -10 C1 2 3 4 5 6 L7 8Z')
        segments = subpaths[0]['segments']
        self.assertEqual(segments[0], ('l', [(10.0, 0.0)]))
        self.assertEqual(segments[1], ('l', [(10.0, -10.0)]))
        self.assertEqual(segments[2], ('c', [(1.0, 2.0), (3.0, 4.0), (5.0, 6.0)]))
        self.assertEqual(segments[3], ('l', [(7.0, 8.0)]))


class PathDataTest(unittest.TestCase):
    def square(self, x, y, side):
        start = potrace_point(x, y)
        segments = [
            ('l', [potrace_point(x + side, y)]),
            ('l', [potrace_point(x + side, y + side)]),
            ('l', [potrace_point(x, y + side)]),
        ]
        return {'start': start, 'segments': segments}

    def test_writes_relative_units_with_y_down(self):
        self.assertEqual(v.path_data([self.square(1, 2, 3)], HEIGHT), 'M2 4l6 0 0 6-6 0z')

    def test_drops_zero_length_lines_after_rounding(self):
        subpath = self.square(1, 2, 3)
        subpath['segments'].insert(0, ('l', [potrace_point(1.1, 2.1)]))
        self.assertEqual(v.path_data([subpath], HEIGHT), 'M2 4l6 0 0 6-6 0z')

    def test_rounding_error_does_not_accumulate(self):
        # Diez pasos de 0.3 px (0.6 unidades): redondear cada paso daría 10 unidades; en absoluto llegan a 6.
        segments = [('l', [potrace_point(0.3 * (i + 1), 0)]) for i in range(10)]
        data = v.path_data([{'start': potrace_point(0, 0), 'segments': segments}], HEIGHT)
        self.assertEqual(data, 'M0 0l1 0 1 0 1 0 1 0 1 0 1 0z')

    def test_curves_use_c_and_negative_values_need_no_separator(self):
        start = potrace_point(5, 5)
        curve = ('c', [potrace_point(4, 5), potrace_point(3, 4), potrace_point(3, 3)])
        self.assertEqual(v.path_data([{'start': start, 'segments': [curve]}], HEIGHT), 'M10 10c-2 0-4-2-4-4z')


class OutsideTest(unittest.TestCase):
    CLIP = (10, 10, 20, 20)

    def test_boxes_completely_outside_are_dropped(self):
        for box in [(0, 0, 9, 9), (21, 12, 30, 15), (12, 0, 15, 9.9), (12, 21, 15, 30)]:
            self.assertTrue(v.outside(box, self.CLIP), box)

    def test_boxes_that_touch_or_cross_the_clip_are_kept(self):
        for box in [(0, 0, 10, 10), (15, 15, 16, 16), (5, 12, 25, 13), (19, 19, 40, 40)]:
            self.assertFalse(v.outside(box, self.CLIP), box)


class ReadColorTest(unittest.TestCase):
    def test_reads_colors_from_tokens(self):
        css = ':root {\n  --color-brand: #8B2821;\n  --color-brand-light: #a3332a;\n  --color-paper: #FDFBF7;\n}'
        self.assertEqual(v.read_color(css, 'color-paper'), '#fdfbf7')
        self.assertEqual(v.read_color(css, 'color-brand'), '#8b2821')

    def test_reads_the_real_tokens_file(self):
        tokens = (Path(__file__).resolve().parents[2] / 'inventario-temporal/public/css/tokens.css').read_text()
        for name in ('color-paper', 'color-brand'):
            self.assertRegex(v.read_color(tokens, name), r'^#[0-9a-f]{6}$')

    def test_missing_token_is_an_error(self):
        with self.assertRaises(ValueError) as error:
            v.read_color(':root { --color-paper-dark: #000000; --color-brand: var(--x); }', 'color-brand')
        self.assertIn('--color-brand', str(error.exception))
        with self.assertRaises(ValueError):
            v.read_color(':root { --color-paper-dark: #000000; }', 'color-paper')


class BuildTest(unittest.TestCase):
    def test_logo_has_title_and_one_path_per_layer(self):
        square = PathDataTest().square(1, 2, 3)
        svg = v.build_logo([('#000000', [square]), ('#902310', [square])], 20, HEIGHT)
        self.assertTrue(svg.startswith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20">'))
        self.assertIn('<title>Veterinaria Castro</title>', svg)
        self.assertEqual(svg.count('<path '), 2)


class BuildIconTest(unittest.TestCase):
    PAPER, BRAND = '#fdfbf7', '#8b2821'
    # Alto del JPG de prueba: con 700 px de alto el recorte del isotipo cabe entero.
    JPG_HEIGHT = 700

    def icon(self, black):
        def to_potrace(px, py):
            return px * SCALE, (self.JPG_HEIGHT - py) * SCALE

        subpaths = [
            {'start': to_potrace(x, y), 'segments': [('l', [to_potrace(x + 4, y)]), ('l', [to_potrace(x + 4, y + 4)])]}
            for x, y in black
        ]
        layers = [('#000000', subpaths), ('#902310', subpaths)]
        return v.build_icon(layers, self.JPG_HEIGHT, self.PAPER, self.BRAND)

    def test_red_square_with_cream_square_inside(self):
        svg = self.icon([(500, 300)])
        self.assertTrue(svg.startswith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">'))
        self.assertIn('<rect width="256" height="256" rx="56" fill="#8b2821"/>', svg)
        # Borde rojo de 16 de 256 en cada lado.
        self.assertIn('<rect x="16" y="16" width="224" height="224" rx="42" fill="#fdfbf7"/>', svg)
        self.assertIn('<title>Veterinaria Castro</title>', svg)

    def test_isotype_is_centered_in_its_176_box(self):
        svg = self.icon([(500, 300)])
        transform = re.search(r'translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)', svg)
        tx, ty, scale = (float(g) for g in transform.groups())
        x0, y0, x1, y1 = v.ISOTYPE_VIEW
        k = v.UNITS_PER_PX

        def place(px, py):
            return tx + px * k * scale, ty + py * k * scale

        left, top = place(x0, y0)
        right, bottom = place(x1, y1)
        # El alto ocupa los 176 de la caja y el ancho queda centrado; el margen cubre el redondeo de scale.
        self.assertAlmostEqual(top, 36, delta=0.01)
        self.assertAlmostEqual(bottom, 212, delta=0.01)
        self.assertAlmostEqual((left + right) / 2, 128, delta=0.01)

    def test_only_black_paths_inside_the_clip_are_kept(self):
        svg = self.icon([(500, 300), (100, 300), (1000, 300)])
        self.assertEqual(svg.count('<path '), 1)
        path_data = ''.join(re.findall(r' d="([^"]*)"', svg))
        self.assertEqual(path_data.count('M'), 1)
        self.assertNotIn('#902310', svg)
        self.assertIn('<g clip-path="url(#c)">', svg)
        self.assertIn('<rect x="636" y="-8" width="1288" height="1352"/>', svg)

    def test_number_trims_trailing_zeros(self):
        self.assertEqual(v.number(-38.6272189), '-38.627219')
        self.assertEqual(v.number(2.5), '2.5')
        self.assertEqual(v.number(36.0), '36')


class MainTest(unittest.TestCase):
    def test_missing_potrace_stops_with_install_command(self):
        with mock.patch('shutil.which', return_value=None):
            with self.assertRaises(SystemExit) as stop:
                v.main()
        self.assertIn('sudo apt install potrace', str(stop.exception.code))

    def test_missing_pillow_stops_with_pointer_to_readme(self):
        with mock.patch('shutil.which', return_value='/usr/bin/potrace'), mock.patch.dict('sys.modules', {'PIL': None}):
            with self.assertRaises(SystemExit) as stop:
                v.main()
        self.assertIn('docs/marca/README.md', str(stop.exception.code))

if __name__ == '__main__':
    unittest.main()
