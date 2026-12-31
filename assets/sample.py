"""Regenerate the included local demo with Python and ReportLab."""
from pathlib import Path

from reportlab import rl_config
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

HERE = Path(__file__).parent
rl_config.useA85 = False
W, H = 595, 842
for name, path in (("G", "ZenKakuGothicNew-Regular"), ("M", "ZenOldMincho-Regular"), ("C", "LibreCaslonText")):
    pdfmetrics.registerFont(TTFont(name, str(HERE / (path + ".ttf"))))

c = canvas.Canvas(str(HERE / "sample.pdf"), pagesize=(W, H), invariant=True)
c.setTitle("上高地 旅のしおり")
c.setAuthor("Folio")
ink, muted, green, fine, white = "#172e32", "#415358", "#137462", "#cfd9d5", "#ffffff"


def label(x, y, text, font="G", size=11, color=ink, track=0, align="left"):
    length = pdfmetrics.stringWidth(text, font, size) + (len(text) - 1) * track
    if align == "center":
        x -= length / 2
    if align == "right":
        x -= length
    t = c.beginText(x, H - y)
    t.setFont(font, size)
    t.setFillColor(HexColor(color))
    t.setCharSpace(track)
    t.textOut(text)
    t.setCharSpace(0)
    c.drawText(t)


def paragraph(x, y, lines, step=20, size=11):
    for i, s in enumerate(lines):
        label(x, y + i * step, s, "G", size, muted, .35)


def line(x, y, a, b, color=fine, width=.6):
    c.setStrokeColor(HexColor(color))
    c.setLineWidth(width)
    c.line(x, H - y, a, H - b)


def photo(file, x, y, w, h, focus=.5):
    ratio = 1.5 if file == "kamikochi" else 2/3
    iw, ih = max(w, h * ratio), max(w / ratio, h)
    c.saveState()
    clip = c.beginPath()
    clip.rect(x, H - y - h, w, h)
    c.clipPath(clip, stroke=0)
    c.drawImage(str(HERE / (file + ".jpg")), x + (w-iw)*.5, H - y - ih + (ih-h)*focus, iw, ih)
    c.restoreState()


def heading(n, title, color=green):
    x, y = 38, 30
    for points in [[(0,0),(8,-11),(16,0),(0,0)],[(11,-8),(16,-15),(26,0),(17,0)],[(5,-6),(8,-4),(10,-6)]]:
        for (a,b),(u,v) in zip(points,points[1:]):
            line(x+a,y+b+3,x+u,y+v+3,color,1.25)
    label(x+34, y+2, "FIELD NOTES", "Helvetica-Bold", 9, color, 1.65)
    label(W-x,y+2,title,"Helvetica",8,color,1.6,"right")
    c.bookmarkPage(str(n))
    c.addOutlineEntry(["上高地", "散策ルート", "森の時間", "旅の準備", "旅の記録"][n-1], str(n))


def kicker(x, y, text):
    line(x,y-3,x+23,y-3,green,1.4)
    label(x+32,y,text,"Helvetica-Bold",8,green,1.65)


def finish(n):
    line(40,779,W-40,779)
    label(40,804,"KAMIKOCHI    /    JAPAN","Helvetica",7.5,muted,1.4)
    label(W-40,804,"0"+str(n),"C",10,ink,0,"right")
    c.showPage()


photo("kamikochi",0,0,W,W/1.5)
heading(1, "TRAVEL GUIDE     /     VOL. 01", white)
label(W/2,102,"Kamikochi","C",58,white,-1,"center")
label(W/2,130,"上高地、清流をめぐる旅","M",12,white,2.8,"center")
photo("forest",349,438,205,304)
kicker(41,449,"INTRODUCTION")
label(40,491,"水と緑の回廊を歩く","M",25,ink,.95)
paragraph(41,528,[
    "北アルプスの山々に抱かれた、初夏の上高地。",
    "まだ雪を残す峰の下を、梓川がゆっくりと曲がり、",
    "透き通った水の底に白い石が光っています。",
    "",
    "河童橋を渡り、川の音を道しるべに森の中へ。",
    "木道を一歩進むたびに、足もとから立ちのぼる",
    "湿った土の匂いが濃くなっていきます。",
    "",
    "立ち止まって耳をすませば、遠くから鳥の声。",
    "今日は時計をしまって、森の速さで歩きます。"
],21)
finish(1)

heading(2,"WALKING ROUTE")
label(40,101,"散策ルート","M",30)
label(554,100,"One day in Kamikochi","C",14,green,0,"right")
photo("kamikochi",40,133,515,208,.91)
kicker(40,386,"ITINERARY")
for i,(time,name,sub) in enumerate([
    ("08:00","大正池","早朝の静かな水面に映る山の形を、スケッチブックに残す。"),
    ("09:30","田代湿原","湿原を渡る風に揺れる草花と、遠くに霞む稜線を眺める。"),
    ("11:00","河童橋","穂高連峰を正面に見ながら、川辺でお弁当を広げる。"),
    ("13:00","明神池","木々の間にのぞく深い緑の池。小さな波紋を目で追う。"),
    ("15:00","梓川のほとり","午後の光で青く輝く川を横目に、来た道をゆっくり戻る。"),
]):
    y = 426 + i*68
    label(42,y,time,"C",15,green)
    label(130,y,name,"M",15)
    paragraph(130,y+21,[sub],size=10.5)
    line(40,y+37,555,y+37)
finish(2)

heading(3,"IN THE WOODS")
photo("forest",40,78,267,409,.65)
kicker(338,128,"FOREST WALK")
label(337,183,"森の時間","M",27)
paragraph(338,236,[
    "木々の葉を透かして、",
    "細い光が木道に落ちている。",
    "",
    "足を止めると、沢のせせらぎと",
    "頭上で葉がこすれる音が、",
    "交互に聞こえてきた。",
    "",
    "同じ緑に見えた森の中に、",
    "いくつの色があるのだろう。"
],22)
label(40,549,"旅先で見つけた色","M",21)
for i,(color,title) in enumerate([("#224b3a","針葉樹の緑"),("#a7bd57","芽吹きの黄緑"),("#48a8b5","浅瀬の青"),("#dcd7c8","河原の石")]):
    x=40+132*i
    c.setFillColor(HexColor(color))
    c.rect(x,H-681,119,98,stroke=0,fill=1)
    label(x,704,title,"G",11)
    label(x,723,color.upper(),"Helvetica",8,muted,1)
finish(3)

heading(4,"PACKING LIST")
kicker(40,99,"BEFORE THE TRIP")
label(40,153,"旅の準備","M",34)
for i,(title,items) in enumerate([("散策の道具",["歩き慣れた靴","軽いリュック","帽子と上着","雨具","水筒と行動食","タオル"]),("記録の道具",["カメラ","予備のバッテリー","フィールドノート","黒鉛筆と色鉛筆","双眼鏡","小さな植物図鑑"])]):
    x=40+273*i
    line(x,201,x+241,201,green,1)
    label(x,237,title,"M",17)
    for j,item in enumerate(items):
        y=278+j*38
        c.setStrokeColor(HexColor(green))
        c.rect(x+1,H-y-1,10,10,fill=0)
        label(x+23,y,item,"G",11.5)
photo("kamikochi",40,523,515,209,.6)
finish(4)

heading(5,"TRAVEL JOURNAL")
kicker(40,101,"FIELD JOURNAL")
label(40,157,"旅の記録","M",34)
label(40,214,"日付","G",11,green)
label(315,214,"天気","G",11,green)
line(76,219,276,219)
line(350,219,555,219)
label(40,282,"今日、心に残った風景","M",15)
for i in range(12):
    line(40,330+i*36,555,330+i*36)
finish(5)
c.save()
