p='scripts/verifyDs25Chrome.mjs'
s=open(p).read()
old='  try { chrome.kill(); } catch {}\n}'
assert s.count(old)==1
s=s.replace(old,'  try { chrome.kill(); } catch {}\n  process.exit(process.exitCode || 0);\n}')
open(p,'w').write(s)
print("ok")
