"""Generates web/inky.js: the Inky ink-jar mascot as inline SVG strings (original artwork, no external files).
Run: python3 tools/mascot/make_inky.py   (the build step then inlines web/inky.js into the page)."""
import re, json, pathlib
DROP="M60 6 C62 22 14 58 14 92 C14 118 34 134 60 134 C86 134 106 118 106 92 C106 58 58 22 60 6Z"
def eyes(m):
    if m=="cheer":
        return '<path d="M34 90 q9 -12 18 0" stroke="#1b2250" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M68 90 q9 -12 18 0" stroke="#1b2250" stroke-width="5" fill="none" stroke-linecap="round"/>'
    dx,dy={"happy":(0,0),"think":(4,-4),"write":(-2,4)}[m]
    e=''
    for cx in (43,77):
        e+=f'<ellipse cx="{cx}" cy="92" rx="10" ry="12" fill="#fff"/><circle cx="{cx+dx}" cy="{92+dy}" r="6.5" fill="#1b2250"/><circle cx="{cx+dx+2}" cy="{90+dy}" r="2.2" fill="#fff"/>'
    return e
def mouth(m):
    return {"happy":'<path d="M48 112 q12 12 24 0" stroke="#1b2250" stroke-width="4.5" fill="none" stroke-linecap="round"/>',
    "think":'<ellipse cx="60" cy="114" rx="5" ry="4.5" fill="#1b2250"/>',
    "cheer":'<path d="M46 108 q14 22 28 0 z" fill="#1b2250"/><path d="M52 116 q8 6 16 0 q-8 -3 -16 0z" fill="#ff8aa0"/>',
    "write":'<path d="M50 112 q10 9 20 0" stroke="#1b2250" stroke-width="4.5" fill="none" stroke-linecap="round"/>'}[m]
def extras(m):
    if m=="think":
        return '<circle cx="104" cy="30" r="4" fill="#9aa6ff"/><circle cx="114" cy="18" r="6" fill="#9aa6ff"/><rect x="104" y="-14" width="40" height="26" rx="13" fill="#fff" stroke="#9aa6ff" stroke-width="3" transform="translate(4 -2)"/><circle cx="116" cy="-1" r="3" fill="#3b4fd6"/><circle cx="127" cy="-1" r="3" fill="#3b4fd6"/><circle cx="138" cy="-1" r="3" fill="#3b4fd6"/><path d="M30 70 q10 -7 20 -2" stroke="#1b2250" stroke-width="3.5" fill="none" stroke-linecap="round"/>'
    if m=="cheer":
        star=lambda x,y,s:f'<path d="M{x} {y-s} l{s*.3} {s*.7} l{s*.7} {s*.3} l-{s*.7} {s*.3} l-{s*.3} {s*.7} l-{s*.3} -{s*.7} l-{s*.7} -{s*.3} l{s*.7} -{s*.3}z" fill="#ffc933"/>'
        return star(10,40,9)+star(112,36,11)+star(100,6,6)+'<circle cx="24" cy="12" r="3.5" fill="#ff6b8b"/><rect x="116" y="64" width="7" height="7" rx="1.5" fill="#34c7a0" transform="rotate(20 119 67)"/>'
    if m=="write":
        return '<g transform="rotate(35 100 110)"><rect x="96" y="82" width="12" height="46" rx="2" fill="#ffc933"/><path d="M96 128 l6 14 l6 -14z" fill="#f2d3a8"/><path d="M99.5 137 l2.5 5 l2.5 -5z" fill="#1b2250"/><rect x="96" y="82" width="12" height="9" rx="2" fill="#ff8aa0"/></g>'
    return ''
def arms(m):
    if m=="cheer":
        return '<path d="M16 96 Q0 80 6 62" stroke="#3b4fd6" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M104 96 Q120 80 114 62" stroke="#3b4fd6" stroke-width="9" fill="none" stroke-linecap="round"/>'
    if m=="write":
        return '<path d="M104 104 Q108 112 100 118" stroke="#3b4fd6" stroke-width="9" fill="none" stroke-linecap="round"/>'
    return '<ellipse cx="13" cy="108" rx="6" ry="8" fill="#3b4fd6" transform="rotate(20 13 108)"/><ellipse cx="107" cy="108" rx="6" ry="8" fill="#3b4fd6" transform="rotate(-20 107 108)"/>'
JAR="M40 38 H80 V52 C98 54 108 64 108 82 V114 C108 128 98 136 84 136 H36 C22 136 12 128 12 114 V82 C12 64 22 54 40 52 Z"
def quill(tx,ty,rot):
    return f'''<g transform="translate({tx} {ty}) rotate({rot})"><path d="M0 -104 C20 -84 22 -44 3 -18 L0 -18 Z" fill="#fff4d6" stroke="#c9a86a" stroke-width="2.5" stroke-linejoin="round"/><path d="M0 -104 C-12 -90 -14 -56 -3 -30 L0 -30 Z" fill="#f3e2b8" stroke="#c9a86a" stroke-width="2.5" stroke-linejoin="round"/><path d="M1 -98 L1 8" stroke="#8a6a3a" stroke-width="3.5" stroke-linecap="round"/><path d="M6 -78 l8 -4 M8 -62 l9 -4 M7 -46 l8 -4 M-4 -72 l-6 -4 M-5 -56 l-7 -4" stroke="#c9a86a" stroke-width="1.6" stroke-linecap="round"/></g>'''
def cork(x,y,rot=0):
    return f'''<g transform="translate({x} {y}) rotate({rot} 16 10)"><path d="M3 0 H29 L32 20 H0 Z" fill="#d9a066" stroke="#a8743c" stroke-width="2.5" stroke-linejoin="round"/><ellipse cx="16" cy="0" rx="13" ry="3.5" fill="#e8b883" stroke="#a8743c" stroke-width="2.5"/><path d="M8 8 h5 M18 13 h6 M10 15 h3" stroke="#a8743c" stroke-width="1.8" stroke-linecap="round"/></g>'''
def dot(m):
    q={"happy":quill(88,66,24),"think":quill(88,66,20),"cheer":quill(88,64,30),"write":quill(62,56,30)}[m]
    c={"happy":cork(44,20),"think":cork(44,20,-10),"cheer":cork(40,0,-14),"write":cork(-26,120,-82)}[m]
    sp=('<g transform="translate(110 4) scale(-1 1)">'+extras(m)+'</g>' if m=="think" else extras(m)) if m in("think","cheer") else ""
    ink='<path d="M104 112 q4 8 0 12" stroke="none"/>'
    drop='<path d="M112 128 q5 -8 10 0 q-5 6 -10 0z" fill="#3b4fd6"/><circle cx="-6" cy="132" r="0"/>' if m=="write" else ""
    return f'''<g>{sp}{q}{arms(m)}<path d="{JAR}" fill="url(#g)"/><path d="M40 38 H80 V52 H40Z" fill="#8f9eff" opacity=".35"/><rect x="34" y="34" width="52" height="9" rx="4" fill="#5565e6" stroke="#3342b8" stroke-width="2"/><path d="M24 74 q-2 14 0 28" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".35" fill="none"/>{c}{eyes(m)}<circle cx="29" cy="108" r="6.5" fill="#ff8aa0" opacity=".7"/><circle cx="91" cy="108" r="6.5" fill="#ff8aa0" opacity=".7"/>{mouth(m)}{drop}</g>'''

def jar_reading():
    book=('<path d="M12 112 Q36 104 60 114 L60 150 Q36 140 12 148 Z" fill="#fffdf6" stroke="#c9b98f" stroke-width="2.5" stroke-linejoin="round"/>'
          '<path d="M108 112 Q84 104 60 114 L60 150 Q84 140 108 148 Z" fill="#fffdf6" stroke="#c9b98f" stroke-width="2.5" stroke-linejoin="round"/>'
          '<path d="M8 150 Q36 140 60 152 Q84 140 112 150" stroke="#8a6a3a" stroke-width="5" fill="none" stroke-linecap="round"/>'
          '<path d="M20 122 Q36 118 52 124 M20 129 Q36 125 52 131 M20 136 Q34 132 46 137 M68 124 Q84 118 100 122 M68 131 Q84 125 100 129 M68 138 Q80 133 98 136" stroke="#9aa3cf" stroke-width="2.2" fill="none" stroke-linecap="round"/>'
          '<path d="M20 129 Q36 125 52 131" stroke="#ffc933" stroke-width="5" opacity=".7" fill="none" stroke-linecap="round"/>')
    arms='<ellipse cx="14" cy="130" rx="7" ry="9" fill="#3b4fd6" transform="rotate(10 14 130)"/><ellipse cx="106" cy="130" rx="7" ry="9" fill="#3b4fd6" transform="rotate(-10 106 130)"/>'
    eyes=''.join(f'<ellipse cx="{cx}" cy="90" rx="10" ry="12" fill="#fff"/><path d="M{cx-10.5} 86 Q{cx} 80 {cx+10.5} 86 L{cx+10.5} 84 Q{cx} 76 {cx-10.5} 84Z" fill="url(#g)"/><circle cx="{cx}" cy="96" r="6.5" fill="#1b2250"/><circle cx="{cx+2}" cy="94" r="2.2" fill="#fff"/>' for cx in (43,77))
    brows='<path d="M32 74 q10 -6 20 0" stroke="#1b2250" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M68 74 q10 -6 20 0" stroke="#1b2250" stroke-width="3.5" fill="none" stroke-linecap="round"/>'
    return f'''{quill(88,66,22)}<path d="{JAR}" fill="url(#g)"/><path d="M40 38 H80 V52 H40Z" fill="#8f9eff" opacity=".35"/><rect x="34" y="34" width="52" height="9" rx="4" fill="#5565e6" stroke="#3342b8" stroke-width="2"/><path d="M24 70 q-2 12 0 24" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".35" fill="none"/>{cork(44,20,-6)}{eyes}{brows}<circle cx="27" cy="106" r="6" fill="#ff8aa0" opacity=".7"/><circle cx="93" cy="106" r="6" fill="#ff8aa0" opacity=".7"/>{book}{arms}'''

def inky():
    eyes=''.join(f'<ellipse cx="{cx}" cy="92" rx="10" ry="12" fill="#fff"/><circle cx="{cx+4.5}" cy="95" r="6.5" fill="#1b2250"/><circle cx="{cx+6.5}" cy="93" r="2.2" fill="#fff"/>' for cx in (43,77))
    brows='<path d="M32 76 q10 -5 20 0" stroke="#1b2250" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M68 76 q10 -5 20 0" stroke="#1b2250" stroke-width="3.5" fill="none" stroke-linecap="round"/>'
    return f'''<ellipse cx="14" cy="112" rx="6" ry="8" fill="#3b4fd6" transform="rotate(20 14 112)"/><path d="{JAR}" fill="url(#g)"/><path d="M40 38 H80 V52 H40Z" fill="#8f9eff" opacity=".35"/><rect x="34" y="34" width="52" height="9" rx="4" fill="#5565e6" stroke="#3342b8" stroke-width="2"/><path d="M24 72 q-2 14 0 28" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".35" fill="none"/>{eyes}{brows}<circle cx="29" cy="110" r="6.5" fill="#ff8aa0" opacity=".7"/><circle cx="91" cy="110" r="6.5" fill="#ff8aa0" opacity=".7"/><path d="M50 116 q10 9 20 0" stroke="#1b2250" stroke-width="4.5" fill="none" stroke-linecap="round"/>'''


def edit_scene():
    pap="#fffdf6"; txt="#2a2f55"; rule="#d8dcf0"; F='font-family="Nunito,Arial,sans-serif"'
    paper=f'''<g><rect x="236" y="130" width="292" height="236" rx="10" fill="#000" opacity=".12" transform="translate(5 6)"/><rect x="236" y="130" width="292" height="236" rx="10" fill="{pap}" stroke="#d9d2b8" stroke-width="2"/>
<path d="M254 176 H510 M254 214 H510 M254 252 H510 M254 290 H510 M254 328 H510" stroke="{rule}" stroke-width="2"/>
<text x="256" y="171" {F} font-size="18" fill="{txt}" textLength="150" lengthAdjust="spacingAndGlyphs">Rain tapped glass.</text>
<text x="256" y="247" {F} font-size="18" fill="{txt}" textLength="62" lengthAdjust="spacingAndGlyphs">She felt</text>
<text x="326" y="247" {F} font-size="18" fill="{txt}" textLength="112" lengthAdjust="spacingAndGlyphs">very, very sad</text>
<text x="440" y="247" {F} font-size="18" fill="{txt}">.</text>
<path d="M322 240 H442" stroke="#e5484d" stroke-width="3.5" stroke-linecap="round"/>
<text x="346" y="224" {F} font-size="22" font-weight="800" fill="#3b4fd6" font-style="italic">hollow</text>
<path d="M382 237 l-6 -8 l-6 8" stroke="#3b4fd6" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round" transform="translate(-8 4)"/></g>'''
    q=quill(468,238,30)
    arm='<path d="M206 292 Q340 322 478 224" stroke="#3b4fd6" stroke-width="11" fill="none" stroke-linecap="round"/><circle cx="481" cy="222" r="9" fill="#3b4fd6"/>'
    dropi='<path d="M465 252 q4 -9 8 0 q-4 6 -8 0z" fill="#3b4fd6"/>'
    jar=f'<g transform="translate(56 150) scale(1.55)">{inky()}</g>'
    cor=cork(44,340,-84)
    return f'{paper}{jar}{cor}{arm}{q}{dropi}'

VB={"happy":"-24 -50 170 200","think":"-24 -50 170 200","cheer":"-24 -50 170 200","write":"-24 -50 170 200","read":"-16 -50 150 205","edit":"36 120 500 250"}
parts={"happy":dot("happy"),"think":dot("think"),"cheer":dot("cheer"),"write":dot("write"),"read":jar_reading(),"edit":edit_scene()}
out={}
for k,v in parts.items():
    v=v.replace("url(#g)","url(#inkg)")
    out[k]=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{VB[k]}" focusable="false" aria-hidden="true">{v}</svg>'
js="// GENERATED by tools/mascot/make_inky.py - Inky, the ink-jar mascot (original artwork).\nvar INKY = "+json.dumps(out,indent=1)+";\n"
pathlib.Path(__file__).resolve().parents[2].joinpath("web","inky.js").write_text(js)
print("wrote web/inky.js", {k:len(v) for k,v in out.items()})
