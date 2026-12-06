from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from reportlab.lib.enums import TA_LEFT
root=Path(__file__).resolve().parents[1]
out=root/'docs/technical-overview.pdf'; out.parent.mkdir(parents=True,exist_ok=True)
styles=getSampleStyleSheet()
styles.add(ParagraphStyle(name='Lead',fontName='Helvetica',fontSize=12,leading=18,textColor=colors.HexColor('#334155'),spaceAfter=15))
styles['Title'].fontSize=26; styles['Title'].leading=31; styles['Title'].alignment=TA_LEFT; styles['Title'].spaceAfter=18
styles['Heading2'].textColor=colors.HexColor('#24554b'); styles['Heading2'].spaceBefore=14; styles['Heading2'].spaceAfter=7
styles['BodyText'].leading=14; styles['BodyText'].spaceAfter=8
story=[]
def p(t,style='BodyText'): story.append(Paragraph(t,styles[style]))
def h(t): p(t,'Heading2')
def footer(c,d):
 c.setStrokeColor(colors.HexColor('#d9e1df')); c.line(42,40,553,40)
 c.setFont('Helvetica',8); c.setFillColor(colors.HexColor('#64748b')); c.drawString(42,27,'Equipment Rental Platform | Technical overview'); c.drawRightString(553,27,str(d.page))
p('Equipment Rental<br/>Platform','Title')
p('A complete rental workflow for shared equipment, with a mobile web client and a desktop administration interface.','Lead')
h('What the application does')
p('Users browse available equipment, reserve a time slot, confirm pickup and return an item with a newly captured photograph. During use, the application shows elapsed time and a running price. Finished rentals retain the final amount, timestamps and evidence.')
p('Administrators manage inventory, review reservations and rentals, inspect issue reports and photographs, and decide when an item needs maintenance. A status-change preview shows which future reservations will be affected. Users receive notifications about pickup, return and cancellation.')
h('Technology and components')
rows=[['Layer','Implementation'],['Client','React 19, TypeScript, Vite; Serbian Latin interface'],['Service','Node.js, Express; server-side authorization and rules'],['Storage','MongoDB 8 replica set; persistent records and photos'],['Mobile','Installable PWA and Capacitor Android source'],['Verification','Node test runner, real MongoDB integration, Playwright']]
t=Table([[Paragraph(v,styles['BodyText']) for v in row] for row in rows],colWidths=[100,411],hAlign='LEFT')
t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#e8efeb')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),8),('RIGHTPADDING',(0,0),(-1,-1),8),('BOTTOMPADDING',(0,0),(-1,-1),6),('TOPPADDING',(0,0),(-1,-1),6),('LINEBELOW',(0,0),(-1,-1),.35,colors.HexColor('#d9e1df'))])); story.append(t)
h('Local start')
p('<font face="Courier">npm ci<br/>npm run build<br/>npm start</font>')
p('Use Node.js 22.12 or newer; Node.js 24 is configured for CI. Open http://127.0.0.1:4173/ for users or /admin for administrators. The first run may download the MongoDB executable. Data persists in .runtime/mongo.')
p('Demo accounts: ana or marko / Demo1234!; administrator: admin / Admin1234!. Names and contacts are fictional. These accounts are intended for local demonstrations.')
story.append(PageBreak())
p('Technical design','Title')
h('A single source of truth')
p('The Express API authenticates requests and checks roles and ownership. The server determines authoritative timestamps, rental prices and permissible state transitions. MongoDB transactions keep related records consistent; conflicting operations on the same equipment item are serialized. Repeated commands use operation keys to avoid duplicate effects.')
p('Reservations distinguish planned time from actual possession. An overdue item continues to block pickup until it is returned. Returning an item remains possible during maintenance. The service stores photo bytes and business records in MongoDB and returns authorized views to each role.')
h('Data and configuration')
p('The default server and managed MongoDB process bind to loopback. The database uses a single-member replica set with persistent WiredTiger storage. An external replica set can be selected with MONGODB_URI and DB_NAME; standalone MongoDB is insufficient for the transaction model. The repository includes .env.example and an optional MongoDB Compose file.')
p('The client caches static application assets for the PWA shell. Authentication, photos and writes need a live server. Camera access requires a secure browser context. Native Android builds use the configurable VITE_NATIVE_API endpoint.')
h('Checks and delivery limits')
p('<font face="Courier">npm run build<br/>npm test<br/>npm run test:e2e</font>')
p('The build includes TypeScript checks. Server tests cover pricing, boundaries, authorization, persistence and concurrent changes against real MongoDB. Browser scenarios exercise user and admin flows, camera handling, stale data, evidence visibility and offline recovery. See docs/testing.md for the recorded run results and execution instructions.')
p('Android project source is included, but an APK build and physical-device camera use have not been verified. Browser camera tests use a synthetic video device. This is a local demonstration and has not received a production security audit. A hosted deployment needs its own access, TLS, data protection and operational configuration.')
h('Where to look next')
p('README.md provides setup and feature guidance. docs/architecture.md explains the components and domain rules. docs/testing.md records validation coverage. SECURITY.md documents deployment limitations. THIRD_PARTY_NOTICES.md and the bundled font licenses preserve asset attribution.')
SimpleDocTemplate(str(out),pagesize=A4,rightMargin=42,leftMargin=42,topMargin=42,bottomMargin=53,title='Equipment Rental Platform - Technical Overview',author='',subject='Application features, architecture and local setup').build(story,onFirstPage=footer,onLaterPages=footer)
print(out)
