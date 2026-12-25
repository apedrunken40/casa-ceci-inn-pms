# Genera index.html a partir de src/pms.html: python3 src/build.py
import shutil,os
s=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'pms.html')).read()
head=r'''<script>if(/github\.io$/.test(location.hostname))location.replace('https://casa-ceci-inn.web.app/'+location.hash)</script>
<meta name="robots" content="noindex, nofollow">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#3a97d4">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Casa Ceci">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" href="favicon.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/10.12.2/firebase-functions-compat.js"></script>
<script src="config.js"></script>'''
s=s.replace('<meta name="viewport" content="width=device-width,initial-scale=1">',head,1)
s=s.replace("for(let i=0;i<30&&!(window.claude&&window.claude.use);i++)","for(let i=0;i<2&&!(window.claude&&window.claude.use);i++)")
s=s.replace("Modo local: los datos se guardan solo en este navegador.","Modo demostración: falta conectar la base de datos; los datos se guardan solo en este dispositivo.")
s=s.replace('<html lang="es">','<html lang="es" data-theme="light">',1)
s=s.replace("</body>","<script>if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}))</script>\n</body>")
open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','index.html'),'w').write(s)
