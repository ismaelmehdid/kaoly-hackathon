"""The quote as a PDF file: the same document as dispatch-ui/src/components/customer-document.tsx, for the technician's phone."""
import re
from io import BytesIO

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas

MONTHS = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()
DEPOT = {"idf": "Gennevilliers", "lyon": "Vénissieux"}
INK, GREY, RULE = HexColor("#171717"), HexColor("#737373"), HexColor("#e5e5e5")
LEFT, RIGHT, MIDDLE = 56, A4[0] - 56, 300  # points


def number(value: float) -> str:
    return f"{value:g}".replace(".", ",")


def euro(value: float) -> str:
    return f"{value:,.2f} €".replace(",", " ").replace(".", ",")


def render(job: dict, evidence: dict) -> bytes:
    plan, quote = job["plan"], job["quote"]
    customer, machine = plan["customer"], plan["machine"]
    file, plate = evidence["customer"] or {}, evidence["machine"] or {}
    year, month, day = job["appointment"]["date"].split("-")
    out = BytesIO()
    page = Canvas(out, pagesize=A4, lang="fr")
    page.setTitle(f"Devis {job['id']}")
    page.setAuthor("Brévane")

    def put(x, y, text, size=10, color=INK, bold=False, right=False):
        page.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        page.setFillColor(color)
        (page.drawRightString if right else page.drawString)(x, y, text)

    def rule(y, color=RULE, left=LEFT):
        page.setStrokeColor(color)
        page.line(left, y, RIGHT, y)

    def block(x, y, title, name, lines):
        put(x, y, title, color=GREY)
        for size_bold, text in [(True, name), *((False, line) for line in lines if line)]:
            for part in simpleSplit(text, "Helvetica-Bold" if size_bold else "Helvetica", 10, 235):
                y -= 14
                put(x, y, part, bold=size_bold)
        return y

    put(LEFT, 770, "Brévane", 17, bold=True)
    put(LEFT, 754, "Froid & Cuisine", color=GREY)
    put(LEFT, 740, f"Agence de {DEPOT[customer['agency']]}", color=GREY)
    put(RIGHT, 768, "Devis", 20, bold=True, right=True)
    put(RIGHT, 752, f"N° {job['id']}", right=True)
    put(RIGHT, 738, f"Intervention du {int(day)} {MONTHS[int(month) - 1]} {year}", color=GREY, right=True)
    rule(718)

    siret = re.sub(r"^(\d{3})(\d{3})(\d{3})(\d{5})$", r"\1 \2 \3 \4", file.get("siret") or "")
    contract = "Sans contrat" if quote["plan"] == "none" else f"Contrat {quote['plan']}, {machine['contractId']}"
    y = min(
        block(LEFT, 696, "Client", customer["name"], [
            file.get("address"), f"{customer['postcode']} {customer['city']}", siret and f"SIRET {siret}", f"Client {customer['id']}"]),
        block(MIDDLE, 696, "Matériel", f"{machine['type']} {machine['brand']}", [
            f"{machine['model']}, {machine['location']}", plate.get("serial") and f"N° de série {plate['serial']}", contract]))
    y -= 26
    put(LEFT, y, "Panne signalée", color=GREY)
    for part in simpleSplit(f"« {job['text']} »", "Helvetica", 10, RIGHT - LEFT):
        y -= 14
        put(LEFT, y, part)
    y -= 16
    rule(y)

    quantity, unit = 360, 440
    y -= 28
    for x, title in ((quantity, "Qté"), (unit, "PU HT"), (RIGHT, "Total HT")):
        put(x, y, title, color=GREY, right=True)
    put(LEFT, y, "Désignation", color=GREY)
    y -= 8
    rule(y, INK)
    for line in quote["lines"]:
        y -= 18
        put(quantity, y, number(line["quantity"]) + (" h" if line["kind"] == "labour" else ""), right=True)
        put(unit, y, euro(line["unitPrice"]), right=True)
        put(RIGHT, y, "Inclus au contrat" if line["included"] else euro(line["total"]), right=True)
        for i, part in enumerate(simpleSplit(line["label"], "Helvetica", 10, 270)):
            y -= 13 if i else 0
            put(LEFT, y, part)
        y -= 9
        rule(y)
    if not any(line["kind"] == "part" for line in quote["lines"]):
        y -= 18
        put(LEFT, y, "Aucune pièce posée", color=GREY)

    y -= 28
    put(MIDDLE + 60, y, "Total HT")
    put(RIGHT, y, euro(quote["totalExclVat"]), right=True)
    y -= 17
    put(MIDDLE + 60, y, "TVA 20 %")
    put(RIGHT, y, euro(quote["vat"]), right=True)
    y -= 9
    rule(y, INK, MIDDLE + 60)
    y -= 18
    put(MIDDLE + 60, y, "Total TTC", 12, bold=True)
    put(RIGHT, y, euro(quote["totalInclVat"]), 12, bold=True, right=True)

    y -= 60
    for x, title in ((LEFT, "Validé par Brévane"), (MIDDLE, "Bon pour accord, le client")):
        put(x, y, title, color=GREY)
        page.setStrokeColor(GREY)
        page.line(x, y - 44, x + 215, y - 44)
    put(LEFT, 48, "Démonstration. Pour Brévane, SIRET, numéro de TVA et échéance de paiement : absents des données, à compléter avant envoi.", 7.5, GREY)
    page.save()
    return out.getvalue()
