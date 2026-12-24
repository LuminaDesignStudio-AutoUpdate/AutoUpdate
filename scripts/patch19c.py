
p='scripts/verifyDs19Chrome.mjs'
s=open(p).read()
def rep(a,b):
    global s
    assert a in s, a
    s=s.replace(a,b)
rep('''  const cr = await canvasRect();\n  await key("l", "KeyL", 76);''','''  await evalJs("window.confirm = () => true;");
  await evalJs("[...document.querySelectorAll('.top-btn')].find((b) => b.textContent.trim() === 'New').click();");
  await sleep(400);
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  const cr = await canvasRect();
  await key("l", "KeyL", 76);''')
rep('check("Drew two large ellipses with Ellipse tool", before', 'check("Drew two large ellipses with Ellipse tool on a blank document", before')
rep('''  await shot("04-logo-ellipses-opened.png");''','''  await key("0", "Digit0", 48, 2);
  await sleep(300);
  await shot("04-logo-ellipses-opened.png");''')
rep('''  await minusFront();\n  await shot("05-logo-minus-front.png");''','''  await minusFront();
  await key("0", "Digit0", 48, 2);
  await sleep(300);
  await shot("05-logo-minus-front.png");''')
open(p,'w').write(s)
print("ok")
