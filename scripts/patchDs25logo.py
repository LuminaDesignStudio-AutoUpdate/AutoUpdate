import re, urllib.parse
root='/workspace/vector-editor/'
svg=open(root+'brand/lumina-logo.svg').read()
vb=re.search(r'viewBox="([^"]+)"',svg).group(1)
inner=svg[svg.index('>')+1:svg.rindex('</svg>')].strip('\n')
inner_jsx=inner.replace('fill-rule=','fillRule=')
comp='''import React from "react";

/**
 * Kory's custom LUMINA DESIGN STUDIO logo, generated from brand/lumina-logo.lumina.json
 * (extracted from his LUMINA Vector PDF export).
 */
export const LUMINA_LOGO_VIEWBOX = "%s";

interface LuminaLogoProps {
  height?: number;
  className?: string;
  title?: string;
}

export const LuminaLogo: React.FC<LuminaLogoProps> = ({
  height = 28,
  className,
  title = "LUMINA Design Studio"
}) => (
  <svg
    className={className}
    viewBox={LUMINA_LOGO_VIEWBOX}
    height={height}
    role="img"
    aria-label={title}
    focusable="false"
    style={{ height, width: "auto", display: "block", flexShrink: 0 }}
  >
    <title>{title}</title>
%s
  </svg>
);

export default LuminaLogo;
''' % (vb, inner_jsx)
open(root+'src/components/LuminaLogo.tsx','w').write(comp)
open(root+'brand/favicon.svg','w').write(svg)

x,y,w,h=[float(v) for v in vb.split()]
side=max(w,h)
sx=x-(side-w)/2; sy=y-(side-h)/2
sq_vb=' '.join(str(round(v,2)) for v in (sx,sy,side,side))
sq=svg.replace('viewBox="%s"'%vb,'viewBox="%s"'%sq_vb,1)
open(root+'brand/favicon-square.svg','w').write(sq)

html=open(root+'index.html').read()
enc=urllib.parse.quote(sq.replace('\n','\n'), safe=" /:=,'().-").replace(' ','%20').replace('"','%22').replace('<','%3C').replace('>','%3E').replace('#','%23')
new,n=re.subn(r'(href="data:image/svg\+xml,)[^"]*(")', lambda m: m.group(1)+enc+m.group(2), html, count=1)
print('favicon replaced',n)
open(root+'index.html','w').write(new)
print(vb, sq_vb)
