p='scripts/verifyDs25Chrome.mjs'
s=open(p).read()
old='    } else if (msg.method === "Runtime.exceptionThrown") {'
assert s.count(old)==1
s=s.replace(old,'    } else if (msg.method === "Page.javascriptDialogOpening") {\n      // Unsaved-work beforeunload guard would otherwise pause Page.reload forever.\n      ws.send(JSON.stringify({ id: nextId++, method: "Page.handleJavaScriptDialog", params: { accept: true } }));\n' + old,1)
n=s.count('await send("Page.reload", { ignoreCache: true });')
s=s.replace('await send("Page.reload", { ignoreCache: true });','await evalJs("window.onbeforeunload = null;");\n  await send("Page.reload", { ignoreCache: true });')
open(p,'w').write(s)
print("reloads patched", n)
