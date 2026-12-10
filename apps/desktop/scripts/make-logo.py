# Usage: python3 apps/desktop/scripts/make-logo.py apps/desktop/assets/brand
# Generates the Offerward logo set (anime style, primary colours) into apps/desktop/assets/brand.
import math, os, sys
OUT = sys.argv[1]
# Bold hot colours, matte: flat tonal shades, no white shine. Primary blue only for the AI circuit in the arm.
INK, WHITE = "#140808", "#fff3e0"                 # outline (warm near-black); WHITE is a matte cream, not pure white
LIGHT, SHADOW, MID = "#57494a", "#3a2f30", "#c1121f"  # fist: matte graphite face, darker graphite shade, hot red folds
BLUE, BLUE2 = "#d62828", "#e2412f"                 # the tile: crimson with matte red-orange focus rays
RED, RED_D, YEL = "#f77f00", "#c75f00", "#ffba08"  # wrist band and tip plate (hot orange); knuckle lights
CIRCUIT = "#3a86ff"
BURST_OUT, BURST_IN = "#f77f00", "#ffba08"
FINGERS = [(143,150,54,112,202), (201,134,54,128,190), (259,140,54,122,194), (317,162,52,100,210)]
BOTTOM = 262

def star4(x, y, s, fill, line):
    k = s * 0.18
    return (f'<path d="M{x} {y-s}Q{x+k} {y-k} {x+s} {y}Q{x+k} {y+k} {x} {y+s}Q{x-k} {y+k} {x-s} {y}Q{x-k} {y-k} {x} {y-s}Z" '
            f'fill="{fill}" stroke="{line}" stroke-width="5" stroke-linejoin="round"/>')

def burst(cx, cy, r1, r2, n, fill, line, sw=9):
    pts = []
    for i in range(n * 2):
        a = math.pi * i / n - math.pi / 2
        r = r1 if i % 2 == 0 else r2
        pts.append(f"{cx + r*math.cos(a):.1f},{cy + r*math.sin(a):.1f}")
    return f'<polygon points="{" ".join(pts)}" fill="{fill}" stroke="{line}" stroke-width="{sw}" stroke-linejoin="round"/>'

def rays(cx, cy, n, fill):
    out = []
    for i in range(0, n, 2):
        a1, a2 = 2*math.pi*i/n, 2*math.pi*(i+1)/n
        out.append(f"M{cx} {cy}L{cx+700*math.cos(a1):.1f} {cy+700*math.sin(a1):.1f}L{cx+700*math.cos(a2):.1f} {cy+700*math.sin(a2):.1f}Z")
    return f'<path d="{"".join(out)}" fill="{fill}"/>'

def fist(mono=None, arm_bottom=480, arm_exits=False):
    """The fist. mono=(fill, line) draws it in one colour: solid shapes, details as lines."""
    L, S, M, R, RD, Y, K = (LIGHT, SHADOW, MID, RED, RED_D, YEL, INK) if not mono else (mono[0],) * 6 + (mono[1],)
    det = K if not mono else mono[1]       # detail lines
    OW = 10 if not mono else 4             # outlines: bold in colour; thin separators in one colour
    g = []
    # forearm
    if arm_exits:
        arm = "M184 352H328L346 512H166Z"; shade = "M290 352H328L346 512H300Z"
    else:
        b = arm_bottom
        arm = f"M184 352H328L342 {b-10}Q343 {b} 333 {b}H179Q169 {b} 170 {b-10}Z"; shade = f"M290 352H328L342 {b-10}Q343 {b} 333 {b}H298Z"
    g.append(f'<path d="{arm}" fill="{L}"/>')
    if not mono: g.append(f'<path d="{shade}" fill="{S}"/>')
    g.append(f'<path d="{arm}" fill="none" stroke="{K}" stroke-width="{OW}" stroke-linejoin="round"/>')
    # circuit on the forearm: the AI inside the worker
    g.append(f'<path d="M214 372V396L232 414V470M298 372V390L282 406V470" fill="none" stroke="{CIRCUIT if not mono else det}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>')
    for (x, y) in [(214,372),(298,372)]:
        g.append(f'<circle cx="{x}" cy="{y}" r="7" fill="{Y if not mono else L}" stroke="{det}" stroke-width="4"/>')
    g.append(f'<rect x="234" y="378" width="44" height="30" rx="9" fill="{Y if not mono else det}" stroke="{K}" stroke-width="6"/>')
    g.append(f'<path d="M246 393H266" stroke="{K if not mono else L}" stroke-width="5" stroke-linecap="round"/>')
    # wrist band
    g.append(f'<rect x="168" y="314" width="176" height="46" rx="12" fill="{R}"/>')
    if not mono: g.append(f'<rect x="168" y="338" width="176" height="22" rx="10" fill="{RD}"/>')
    g.append(f'<rect x="168" y="314" width="176" height="46" rx="12" fill="none" stroke="{K}" stroke-width="{OW}"/>')
    for x in (190, 322):
        g.append(f'<circle cx="{x}" cy="337" r="7" fill="{Y if not mono else L}" stroke="{det}" stroke-width="4"/>')
    # back of the hand
    palm = "M140 236Q138 226 150 224H362Q374 226 372 236L360 312Q358 322 346 322H166Q154 322 152 312Z"
    g.append(f'<path d="{palm}" fill="{L}"/>')
    if not mono: g.append(f'<path d="M150 290H364L360 312Q358 322 346 322H166Q154 322 152 312Z" fill="{S}"/>')
    g.append(f'<path d="{palm}" fill="none" stroke="{K}" stroke-width="{OW}" stroke-linejoin="round"/>')
    for x in (176, 336):
        g.append(f'<circle cx="{x}" cy="298" r="6" fill="{Y if not mono else det}" stroke="{K}" stroke-width="4"/>')
    # fingers: light face, cel shadow on the right, folded segment below, knuckle light on top
    for (x, y, w, h, fy) in FINGERS:
        g.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="25" fill="{S if not mono else L}"/>')
        if not mono: g.append(f'<rect x="{x}" y="{y}" width="{w-15}" height="{h-8}" rx="22" fill="{L}"/>')
        g.append(f'<rect x="{x+6}" y="{fy}" width="{w-12}" height="{BOTTOM-fy-6}" rx="14" fill="{M if not mono else L}" stroke="{det}" stroke-width="6"/>')
        g.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="25" fill="none" stroke="{K}" stroke-width="{OW}"/>')
        g.append(f'<rect x="{x+15}" y="{y+17}" width="{w-30}" height="12" rx="6" fill="{Y if not mono else det}" stroke="{K}" stroke-width="4"/>')
    # thumb across the fingers, red tip plate
    t = ['<g transform="rotate(-14 222 250)">']
    t.append(f'<rect x="130" y="226" width="172" height="52" rx="26" fill="{S if not mono else L}"/>')
    if not mono: t.append(f'<rect x="130" y="226" width="172" height="36" rx="18" fill="{L}"/>')
    t.append(f'<rect x="130" y="226" width="172" height="52" rx="26" fill="none" stroke="{K}" stroke-width="{OW}"/>')
    t.append(f'<path d="M232 232V272" stroke="{det}" stroke-width="6" stroke-linecap="round"/>')
    t.append(f'<rect x="254" y="236" width="34" height="32" rx="11" fill="{R if not mono else det}" stroke="{K}" stroke-width="6"/>')
    t.append('</g>')
    g += t
    return "\n    ".join(g)

def head(vb, w, h, desc):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{w}" height="{h}" role="img" aria-labelledby="t d">\n'
            f'  <title id="t">Offerward</title>\n  <desc id="d">{desc}</desc>\n')

SPARKLES = lambda line=INK: "\n    ".join([star4(404, 104, 30, WHITE, line), star4(110, 120, 20, WHITE, line), star4(430, 300, 16, BURST_IN, line)])

# 1. App icon: blue tile with anime focus rays, yellow impact burst, the fist punching up out of the frame.
icon = head("0 0 512 512", 512, 512, "A raised robot fist in hot red, orange and yellow, bursting out of an anime impact star on a blue tile.") + f'''  <defs><clipPath id="tile"><rect width="512" height="512" rx="112"/></clipPath></defs>
  <g clip-path="url(#tile)">
    <rect width="512" height="512" fill="{BLUE}"/>
    {rays(256, 236, 36, BLUE2)}
    {burst(256, 232, 214, 168, 14, BURST_OUT, INK, 10)}
    {burst(256, 232, 164, 134, 14, BURST_IN, "none", 0)}
    {SPARKLES()}
    {fist(arm_exits=True)}
  </g>
</svg>
'''
# 2. Mark: a sticker: the burst and the fist, no tile.
mark = head("26 10 460 480", 460, 480, "A raised robot fist in hot red, orange and yellow, bursting out of an anime impact star.") + f'''  <g>
    {burst(256, 232, 214, 168, 14, BURST_OUT, INK, 10)}
    {burst(256, 232, 164, 134, 14, BURST_IN, "none", 0)}
    {SPARKLES()}
    {fist(arm_bottom=478)}
  </g>
</svg>
'''
# 3. One colour: the fist alone, solid with line details.
mono = lambda fill, line, d: head("130 100 252 392", 252, 392, f"A raised robot fist in one colour, {d}.") + f'''  <g>
    {fist(mono=(fill, line), arm_bottom=478)}
  </g>
</svg>
'''
# 4. Horizontal lockup: the mark, then an anime title wordmark (system fonts: outline the text before print).
TITLE = "font-family=\"'Arial Black', 'Helvetica Neue', Arial, sans-serif\" font-size=\"98\" font-weight=\"900\" font-style=\"italic\" letter-spacing=\"-2\""
lock = head("0 0 860 230", 860, 230, "The Offerward robot fist beside the Offerward wordmark.") + f'''  <g transform="translate(6 4) scale(.46)">
    {burst(256, 232, 214, 168, 14, BURST_OUT, INK, 10)}
    {burst(256, 232, 164, 134, 14, BURST_IN, "none", 0)}
    {SPARKLES()}
    {fist(arm_bottom=478)}
  </g>
  <g transform="translate(236 0)">
    <text x="8" y="140" {TITLE} fill="{INK}">Offer<tspan>ward</tspan></text>
    <text x="0" y="132" {TITLE} fill="#d62828" stroke="{INK}" stroke-width="7" paint-order="stroke" stroke-linejoin="round">Offer<tspan fill="#f77f00">ward</tspan></text>
    <path d="M6 160H560" stroke="{YEL}" stroke-width="14" stroke-linecap="round"/>
    <path d="M6 160H560" stroke="{INK}" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 18"/>
    <text x="8" y="206" font-family="ui-monospace, 'SF Mono', Menlo, monospace" font-size="22" font-weight="700" letter-spacing="5" fill="{INK}">AUTOMATION THAT WORKS FOR YOU</text>
  </g>
</svg>
'''
files = {"offerward-icon.svg": icon, "offerward-mark.svg": mark, "offerward-mark-mono-dark.svg": mono("#0a0a0a", "#ffffff", "for light backgrounds"),
         "offerward-mark-mono-light.svg": mono("#ffffff", "#0a0a0a", "for dark backgrounds"), "offerward-logo-horizontal.svg": lock}
for name, svg in files.items():
    with open(os.path.join(OUT, name), "w") as f: f.write(svg)
print("wrote", ", ".join(files))
