from __future__ import annotations

import io
from pathlib import Path
from typing import Iterable

import pandas as pd
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader


ROOT = Path(__file__).resolve().parents[1]
SOURCE_PDF = Path(r"C:\Users\USER\Documents\SkyworkCode\2026-07-10\draft-b54fdfa5-0b86-446b-ba99-98523d5da7af\semiconductor_yield_rag_portfolio.pdf")
OUT_DIR = ROOT / "artifacts" / "portfolio_pdf"
PDF_OUT = OUT_DIR / "semiconductor_yield_rag_portfolio_rebuilt.pdf"

W, H = 1920, 1080
BG = (244, 248, 252)
CARD = (255, 255, 255)
INK = (13, 27, 47)
MUTED = (88, 100, 116)
LINE = (215, 223, 231)
BLUE = (38, 106, 184)
TEAL = (21, 132, 124)
GREEN = (31, 149, 104)
RED = (227, 68, 77)
YELLOW = (183, 141, 18)


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    path = r"C:\Windows\Fonts\malgunbd.ttf" if bold else r"C:\Windows\Fonts\malgun.ttf"
    return ImageFont.truetype(path, size)


F = {
    "eyebrow": font(24, True),
    "title": font(56, True),
    "h2": font(32, True),
    "h3": font(24, True),
    "body": font(23),
    "small": font(19),
    "tiny": font(16),
    "metric": font(38, True),
}


def draw_text(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, fnt=None, fill=INK, anchor=None):
    draw.text(xy, text, font=fnt or F["body"], fill=fill, anchor=anchor)


def text_width(draw: ImageDraw.ImageDraw, text: str, fnt) -> int:
    if not text:
        return 0
    return int(draw.textbbox((0, 0), text, font=fnt)[2])


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt, max_width: int) -> list[str]:
    lines: list[str] = []
    for paragraph in text.split("\n"):
        words = paragraph.split(" ")
        current = ""
        for word in words:
            candidate = word if not current else f"{current} {word}"
            if text_width(draw, candidate, fnt) <= max_width:
                current = candidate
            else:
                if current:
                    lines.append(current)
                current = word
        if current:
            lines.append(current)
    return lines


def rounded(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], radius: int = 22, fill=CARD, outline=LINE, width: int = 2):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def card(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], title: str | None = None):
    rounded(draw, box)
    if title:
        draw_text(draw, (box[0] + 26, box[1] + 24), title, fnt=F["h2"])


def bullet_block(draw: ImageDraw.ImageDraw, x: int, y: int, items: Iterable[str], max_width: int, fnt=None, gap: int = 18) -> int:
    fnt = fnt or F["body"]
    for item in items:
        draw.ellipse((x, y + 10, x + 12, y + 22), fill=GREEN)
        lines = wrap(draw, item, fnt, max_width - 34)
        for line in lines:
            draw_text(draw, (x + 34, y), line, fnt=fnt, fill=INK)
            y += fnt.size + 6
        y += gap
    return y


def paragraph(draw: ImageDraw.ImageDraw, x: int, y: int, text: str, max_width: int, fnt=None, fill=MUTED, line_gap: int = 8) -> int:
    fnt = fnt or F["body"]
    for line in wrap(draw, text, fnt, max_width):
        draw_text(draw, (x, y), line, fnt=fnt, fill=fill)
        y += fnt.size + line_gap
    return y


def metric_chip(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], label: str, value: str, fill=(236, 244, 250), ink=BLUE):
    rounded(draw, box, radius=18, fill=fill, outline=(208, 218, 228), width=1)
    draw_text(draw, (box[0] + 20, box[1] + 18), label, fnt=F["tiny"], fill=ink)
    draw_text(draw, (box[0] + 20, box[1] + 46), value, fnt=F["h3"])


def table_card(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    headers: list[str],
    rows: list[list[str]],
    col_widths: list[int] | None = None,
):
    card(draw, box)
    x1, y1, x2, y2 = box
    if col_widths is None:
        col_widths = [(x2 - x1 - 48) // len(headers)] * len(headers)

    x = x1 + 24
    for i, head in enumerate(headers):
        draw_text(draw, (x + sum(col_widths[:i]), y1 + 20), head, fnt=F["small"], fill=BLUE)
    draw.line((x1 + 24, y1 + 56, x2 - 24, y1 + 56), fill=LINE, width=2)

    row_y = y1 + 74
    for row in rows:
        wrapped_cells = [wrap(draw, cell, F["small"], col_widths[i] - 24) for i, cell in enumerate(row)]
        row_h = max(max(len(lines) for lines in wrapped_cells) * (F["small"].size + 7), 42)
        for i, lines in enumerate(wrapped_cells):
            cell_x = x1 + 24 + sum(col_widths[:i])
            cy = row_y
            for line in lines:
                draw_text(draw, (cell_x, cy), line, fnt=F["small"])
                cy += F["small"].size + 7
        row_y += row_h + 12


def flow_box(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], title: str, desc: str, accent=False):
    card(draw, box)
    draw_text(draw, (box[0] + 24, box[1] + 18), title, fnt=F["h3"], fill=TEAL if accent else INK)
    paragraph(draw, box[0] + 24, box[1] + 62, desc, box[2] - box[0] - 48, fnt=F["small"], fill=MUTED, line_gap=6)


def arrow(draw: ImageDraw.ImageDraw, x: int, y: int):
    draw.line((x, y, x + 44, y), fill=TEAL, width=7)
    draw.polygon([(x + 44, y), (x + 28, y - 12), (x + 28, y + 12)], fill=TEAL)


def page(section: str, title: str, subtitle: str, num: int):
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    draw_text(d, (84, 62), section.upper(), fnt=F["eyebrow"], fill=BLUE)
    draw_text(d, (84, 108), title, fnt=F["title"])
    draw_text(d, (84, 164), subtitle, fnt=F["body"], fill=MUTED)
    draw_text(d, (1780, 82), f"{num:02d}", fnt=font(34, True), fill=TEAL, anchor="ra")
    draw_text(d, (84, 1038), "Toy Project Portfolio | Semiconductor Yield RAG System", fnt=F["small"], fill=(128, 138, 148))
    return im, d


def paste_fit(base: Image.Image, src: Image.Image, box: tuple[int, int, int, int], radius: int = 16):
    x1, y1, x2, y2 = box
    bw, bh = x2 - x1, y2 - y1
    img = src.convert("RGB")
    img.thumbnail((bw, bh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (bw, bh), CARD)
    canvas.paste(img, ((bw - img.width) // 2, (bh - img.height) // 2))
    mask = Image.new("L", (bw, bh), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle((0, 0, bw, bh), radius=radius, fill=255)
    base.paste(canvas, (x1, y1), mask)


def extract_pages() -> list[Image.Image]:
    reader = PdfReader(str(SOURCE_PDF))
    pages: list[Image.Image] = []
    for p in reader.pages:
        img_obj = p.images[0]
        pages.append(Image.open(io.BytesIO(img_obj.data)).convert("RGB"))
    return pages


def crop(page: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    return page.crop(box)


def stats():
    df = pd.read_csv(ROOT / "dataset" / "semiconductor_yield_forecasting_data.csv")
    return {
        "rows": len(df),
        "lots": df["lot_id"].nunique(),
        "wafers": df["wafer_id"].nunique(),
        "date_min": df["process_date"].min(),
        "date_max": df["process_date"].max(),
    }


def build_pages() -> list[Image.Image]:
    source = extract_pages()
    s = stats()
    pages: list[Image.Image] = []

    # 01 Cover
    im, d = page("Overview", "반도체 수율 RAG 분석 시스템", "토이 프로젝트 | React · Supabase · Edge Functions · Pinecone · Gemini", 1)
    paragraph(d, 88, 206, "웨이퍼 단위 공정 데이터와 품질 데이터를 바탕으로 수율 위험을 계산하고, 검색 기반 AI 답변으로 원인과 대응을 빠르게 찾는 포트폴리오입니다.", 1120, fnt=F["body"])
    for x, (label, value) in zip([88, 390, 692, 994, 1296], [
        ("데이터", f"{s['rows']:,} wafers"),
        ("Lot", f"{s['lots']} lots"),
        ("범위", "2023-01 ~ 02"),
        ("Backend", "Supabase + Edge"),
        ("AI", "Pinecone + Gemini"),
    ]):
        metric_chip(d, (x, 332, x + 260, 430), label, value)
    card(d, (88, 512, 1836, 900), "프로젝트 목적")
    paragraph(d, 120, 592, "Lot/웨이퍼 조회 - 위험 점수 계산 - 문서 검색 - 원인 분석 - 대응 지침 확인", 1560, fnt=F["h2"], fill=INK)
    paragraph(d, 120, 686, "브라우저는 공개 가능한 Supabase 설정만 사용하고, Pinecone과 Gemini 호출은 Edge Functions가 중계하도록 구성했습니다.", 1580)
    for x, label in zip([120, 360, 620, 914, 1210], ["React", "Supabase", "Edge Functions", "Pinecone", "Gemini"]):
        rounded(d, (x, 790, x + 210, 850), radius=18, fill=(238, 244, 250), outline=(208, 218, 228), width=1)
        draw_text(d, (x + 105, 820), label, fnt=F["small"], fill=BLUE, anchor="mm")
    pages.append(im)

    # 02 Context
    im, d = page("Problem", "현장 문제와 설계 목표", "수율 저하 원인을 더 빨리 찾기 위한 최소 기능을 먼저 정리합니다.", 2)
    card(d, (84, 214, 590, 914), "왜 필요한가")
    bullet_block(d, 120, 294, [
        "Lot 또는 웨이퍼 단위로 수율 저하 징후를 즉시 비교하기 어렵습니다.",
        "CD, Vth, 결함 밀도, 저항 같은 지표가 동시에 흔들릴 때 우선순위를 정하기가 어렵습니다.",
        "보고서, 매뉴얼, 과거 사례가 흩어져 있어 원인 탐색이 느려집니다.",
    ], 394, fnt=F["small"], gap=16)
    card(d, (84, 560, 590, 914), "프로젝트 목표")
    bullet_block(d, 120, 636, [
        "1,250개 웨이퍼 데이터를 안정적으로 저장하고 조회합니다.",
        "규칙 기반 위험 점수와 Pass/Fail 리스크를 빠르게 보여줍니다.",
        "문서 검색과 AI 답변을 한 화면에서 이어서 보게 합니다.",
    ], 394, fnt=F["small"], gap=16)
    card(d, (644, 214, 1836, 914), "문제 흐름")
    flow = [("공정 데이터", "wafer / lot / process"), ("위험 계산", "risk score"), ("문서 검색", "Pinecone"), ("AI 답변", "Gemini RAG")]
    for i, (title, desc) in enumerate(flow):
        x = 690 + i * 260
        flow_box(d, (x, 280, x + 200, 430), title, desc, accent=i in (1, 3))
        if i < len(flow) - 1:
            arrow(d, x + 206, 355)
    paragraph(d, 690, 486, "핵심은 브라우저가 직접 Pinecone/Gemini를 부르지 않도록 경계를 분리하는 것입니다.", 1080, fnt=F["h3"], fill=INK)
    paste_fit(im, crop(source[8], (420, 180, 1750, 950)), (690, 538, 1808, 878))
    pages.append(im)

    # 03 Users
    im, d = page("Users", "사용자와 대표 시나리오", "공정 엔지니어, YIE 담당자, 운영 담당자의 관점을 분리합니다.", 3)
    roles = [
        ("공정 엔지니어", ["웨이퍼별 수율과 CD/Vth 변화 확인", "불안정 Lot의 원인 후보 비교", "공정 조건과 결과를 함께 검토"]),
        ("YIE 담당자", ["수율 위험 점수로 우선 분석 대상을 고름", "Pass/Fail 리스크를 보고 빠른 대응 판단", "과거 사례와 대응 지침을 확인"]),
        ("운영 담당자", ["수집 실패와 재시도 상태를 관리", "인덱싱/검색 오류를 확인", "시스템 상태를 점검"]),
    ]
    for i, (title, items) in enumerate(roles):
        x = 84 + i * 580
        card(d, (x, 220, x + 520, 914), title)
        bullet_block(d, x + 34, 312, items, 450, fnt=F["small"], gap=18)
    pages.append(im)

    # 04 Architecture
    im, d = page("Architecture", "구성 요소와 보안 경계", "React 프론트엔드와 Edge Functions 사이를 분명히 나눕니다.", 4)
    card(d, (84, 220, 614, 914), "구성 요소별 책임")
    table_card(d, (110, 280, 588, 870), ["구성 요소", "책임", "접근 가능 데이터"], [
        ["React Frontend", "조회 화면, 지표 시각화, AI 질의 입력, 결과 표시", "공개 설정값, 사용자 세션, 화면 데이터"],
        ["Supabase Postgres", "공정/품질/결함 데이터와 질의 로그 저장", "RLS 적용 데이터"],
        ["Supabase Edge Functions", "upsert, 위험 점수 계산, RAG 라우팅", "service role key, Pinecone API key, Gemini API key"],
        ["Pinecone", "수율 보고서와 매뉴얼의 의미 검색", "문서 임베딩, 메타데이터"],
        ["Gemini API", "원인 분석과 대응 답변 생성", "최소 컨텍스트"],
    ], col_widths=[110, 170, 170])
    card(d, (644, 220, 1836, 914), "호출 흐름")
    flow = [("React", "조회와 입력"), ("Supabase", "정형 조회"), ("Edge", "중계/검증"), ("Pinecone", "문서 검색"), ("Gemini", "통합 답변")]
    for i, (title, desc) in enumerate(flow):
        x = 690 + i * 222
        flow_box(d, (x, 286, x + 180, 432), title, desc, accent=title in ("Edge", "Gemini"))
        if i < len(flow) - 1:
            arrow(d, x + 186, 359)
    paragraph(d, 690, 478, "브라우저는 데이터 조회만 하고, 검색·생성 API는 Edge Functions 뒤에 숨깁니다.", 1040, fnt=F["h3"])
    pages.append(im)

    # 05 Data
    im, d = page("Data", "데이터 테이블과 적재 규칙", "CSV, 보고서 PDF, 노트북 결과를 하나의 흐름으로 묶습니다.", 5)
    card(d, (84, 220, 614, 914), "핵심 테이블")
    table_card(d, (110, 280, 588, 870), ["테이블", "용도", "주요 컬럼"], [
        ["wafer_measurements", "웨이퍼 공정/품질 원본", "lot_id, wafer_id, process_date, yield, CD, Vth"],
        ["yield_risk_scores", "위험 점수 결과", "risk_score, risk_level, pass_fail_risk"],
        ["document_index_jobs", "Pinecone 인덱싱 상태", "status, chunk_count, indexed_at"],
        ["rag_query_logs", "AI 질의 감사 로그", "query_type, status, created_at"],
    ], col_widths=[150, 180, 170])
    card(d, (644, 220, 1836, 914), "적재 파이프라인")
    flow = [("Mock / API", "데이터 수집"), ("Validate", "형식 확인"), ("Upsert", "Supabase 저장"), ("Index", "Pinecone 업서트"), ("Answer", "RAG 응답")]
    for i, (title, desc) in enumerate(flow):
        x = 690 + i * 222
        flow_box(d, (x, 280, x + 180, 430), title, desc, accent=i in (2, 4))
        if i < len(flow) - 1:
            arrow(d, x + 186, 355)
    bullet_block(d, 700, 488, [
        "같은 Lot와 Wafer, 날짜 조합은 upsert로 갱신합니다.",
        "데이터 수집 실패와 인덱싱 실패는 별도 상태로 남깁니다.",
    ], 1020, fnt=F["small"], gap=14)
    pages.append(im)

    # 06 Risk score
    im, d = page("Risk Score", "수율 위험 점수 계산", "점수는 비교를 돕기 위한 규칙 기반 지표로 둡니다.", 6)
    card(d, (84, 220, 590, 914), "계산 원리")
    bullet_block(d, 120, 300, [
        "CD, Vth, 결함 밀도, 저항 변화 같은 핵심 변수의 편차를 가중합으로 계산합니다.",
        "초기 버전은 1차 프로젝트의 상관관계와 모델링 결과를 참고해 단순화했습니다.",
    ], 394, fnt=F["small"], gap=16)
    card(d, (84, 548, 590, 914), "점수 해석")
    table_card(d, (110, 602, 564, 838), ["점수", "등급", "의미"], [
        ["0~39", "Low", "즉시 조치 필요성이 낮음"],
        ["40~69", "Medium", "원인 후보 확인과 모니터링 필요"],
        ["70~100", "High", "우선 분석이 필요한 상태"],
    ], col_widths=[110, 120, 260])
    card(d, (644, 220, 1836, 914), "위험 분석 화면")
    paste_fit(im, crop(source[10], (500, 160, 1830, 970)), (678, 254, 1804, 884))
    pages.append(im)

    # 07 Dashboard
    im, d = page("Dashboard", "수율 대시보드와 추세 요약", "실무자는 전체 현황을 먼저 보고, 그다음 Lot을 좁혀 갑니다.", 7)
    card(d, (84, 220, 558, 914), "보는 순서")
    bullet_block(d, 120, 300, [
        "전체 수집량과 분석량을 먼저 확인합니다.",
        "평균 수율과 위험 구간 분포를 한 번에 읽습니다.",
        "특정 Lot의 변화 추세를 눌러 봅니다.",
    ], 392, fnt=F["small"], gap=18)
    metric_chip(d, (112, 580, 220, 650), "모수", f"{s['rows']:,}")
    metric_chip(d, (112, 664, 220, 734), "Lot", f"{s['lots']}")
    metric_chip(d, (112, 748, 220, 818), "Wafer", f"{s['wafers']}")
    card(d, (606, 220, 1836, 914), "수율 대시보드")
    paste_fit(im, crop(source[8], (410, 150, 1830, 980)), (636, 260, 1808, 876))
    pages.append(im)

    # 08 Variation
    im, d = page("Variation", "공정 변동성 읽는 법", "상자수염 그래프와 주요 지표의 흔들림을 함께 봅니다.", 8)
    card(d, (84, 220, 574, 914), "읽는 포인트")
    bullet_block(d, 120, 300, [
        "분포가 넓은 지표는 공정 조건 흔들림을 의심합니다.",
        "중앙값이 밀리면 Lot 단위 드리프트 가능성을 봅니다.",
        "결함 밀도와 저항 분포를 같이 보면 원인 후보를 좁히기 쉽습니다.",
    ], 410, fnt=F["small"], gap=16)
    metric_chip(d, (110, 660, 232, 742), "CD", "변동")
    metric_chip(d, (248, 660, 370, 742), "Vth", "변동")
    metric_chip(d, (384, 660, 506, 742), "defect", "밀도")
    card(d, (614, 220, 1836, 914), "변동성 시각화")
    paste_fit(im, crop(source[9], (470, 170, 1810, 940)), (646, 260, 1808, 876))
    pages.append(im)

    # 09 Indexing
    im, d = page("Indexing", "Pinecone 벡터 인덱싱", "보고서와 매뉴얼을 의미 검색 가능한 형태로 바꿉니다.", 9)
    card(d, (84, 220, 614, 914), "인덱싱 대상")
    table_card(d, (110, 276, 588, 786), ["문서 유형", "예시", "용도"], [
        ["1차 수율 분석 보고서", "yield.pdf", "EDA, 모델링 결과, 변수 후보 검색"],
        ["공정 매뉴얼", "식각, 노광, 증착 지침", "원인 분석 및 대응 지침 검색"],
        ["수율 저하 리포트", "과거 Lot 사례", "유사 사례 검색"],
    ], col_widths=[150, 150, 150])
    card(d, (84, 772, 614, 914), "인덱싱 흐름")
    paragraph(d, 118, 828, "문서를 추출하고 chunk와 metadata를 정리한 뒤\n임베딩을 생성해 Pinecone index에 upsert합니다.", 430, fnt=F["tiny"], fill=INK, line_gap=5)
    flow = [("Docs", "PDF/Markdown"), ("Extract", "텍스트 추출"), ("Chunk", "문서 분할"), ("Embed", "임베딩"), ("Pinecone", "벡터 저장")]
    for i, (title, desc) in enumerate(flow):
        x = 688 + i * 218
        flow_box(d, (x, 280, x + 180, 432), title, desc, accent=title == "Pinecone")
        if i < len(flow) - 1:
            arrow(d, x + 186, 356)
    card(d, (688, 460, 1836, 914), "보고서 예시")
    paste_fit(im, crop(source[12], (470, 200, 1790, 920)), (716, 494, 1808, 878))
    pages.append(im)

    # 10 Routing
    im, d = page("Routing", "질문 분류와 경로 선택", "수치 질의와 원인 질의를 먼저 나눠서 처리합니다.", 10)
    card(d, (84, 220, 574, 914), "분류 규칙")
    table_card(d, (110, 276, 548, 620), ["질문 유형", "예시", "처리"], [
        ["수치 질문", "평균 수율은?", "Supabase SQL"],
        ["원인/사례 질문", "CD 편차 원인은?", "Pinecone + Gemini"],
        ["혼합 질문", "수율과 원인 둘 다", "SQL + 검색 결과 통합"],
    ], col_widths=[120, 180, 108])
    bullet_block(d, 120, 684, [
        "숫자를 묻는 질문은 정형 조회만 수행합니다.",
        "원인이나 대응을 묻는 질문은 문서 검색을 먼저 붙입니다.",
        "둘이 섞이면 두 결과를 함께 Gemini에 전달합니다.",
    ], 390, fnt=F["small"], gap=16)
    card(d, (614, 220, 1836, 914), "AI 질의 예시")
    paste_fit(im, crop(source[11], (410, 150, 1830, 980)), (646, 260, 1808, 876))
    pages.append(im)

    # 11 Answers
    im, d = page("Answers", "정형 조회와 원인 분석의 차이", "같은 질문이라도 숫자형과 서술형이 다른 경로를 탑니다.", 11)
    card(d, (84, 220, 914, 914), "정형 질의")
    bullet_block(d, 120, 306, [
        "LOT_0001의 평균 수율은? 같은 질문은 SQL 결과만 돌려줍니다.",
        "Lot, Wafer, 날짜, 지표 값처럼 정확한 수치가 필요한 경우에 사용합니다.",
        "답변은 빠르고 일관적이지만, 해석은 별도의 문서가 필요할 수 있습니다.",
    ], 760, fnt=F["small"], gap=16)
    card(d, (972, 220, 1836, 914), "원인 분석 질의")
    bullet_block(d, 1006, 306, [
        "CD 편차가 큰 경우의 과거 원인처럼 문맥이 필요한 질문은 문서 검색을 동반합니다.",
        "Pinecone이 보고서와 매뉴얼을 찾고 Gemini가 내용을 연결합니다.",
        "최종 답변에는 근거, 유사 사례, 권장 조치가 함께 들어갑니다.",
    ], 760, fnt=F["small"], gap=16)
    pages.append(im)

    # 12 Operations
    im, d = page("Operations", "장애 대응과 다음 단계", "실제 운영에서는 실패를 숨기지 않고 상태로 보여줍니다.", 12)
    card(d, (84, 220, 614, 914), "장애 처리")
    bullet_block(d, 120, 304, [
        "수집 실패는 ingestion_runs에 남기고 재시도합니다.",
        "인덱싱 실패는 document_index_jobs에서 상태를 확인합니다.",
        "RAG 실패는 rag_query_logs에 쌓아 다음 대응을 돕습니다.",
    ], 394, fnt=F["small"], gap=16)
    card(d, (644, 220, 1212, 914), "보안 경계")
    bullet_block(d, 680, 304, [
        "브라우저는 공개 가능한 Supabase 설정값만 사용합니다.",
        "service role key와 API key는 Edge Functions 안에만 둡니다.",
        "RLS 정책으로 직접 조회 범위를 제한합니다.",
    ], 460, fnt=F["small"], gap=16)
    card(d, (1258, 220, 1836, 560), "시스템 상태")
    paste_fit(im, crop(source[13], (380, 150, 1800, 950)), (1282, 282, 1810, 528))
    card(d, (1258, 588, 1836, 914), "마무리")
    bullet_block(d, 1292, 666, [
        "문서, 데이터, AI를 한 화면에서 잇는 흐름은 준비되었습니다.",
        "다음 단계는 실데이터 연결, 성능 튜닝, 리포트 자동화입니다.",
    ], 470, fnt=F["small"], gap=16)
    pages.append(im)

    # 13 Closing
    im, d = page("Result", "정리와 전환점", "이번 버전은 보안 경계와 질의 경로를 함께 설명하도록 맞췄습니다.", 13)
    card(d, (84, 220, 930, 914), "현재까지의 성과")
    bullet_block(d, 120, 304, [
        "1,250개 웨이퍼 데이터 기준의 조회와 위험 점수 흐름을 정리했습니다.",
        "Pinecone 인덱싱과 Gemini RAG 답변 경로를 문서와 UI로 연결했습니다.",
        "브라우저 직접 호출 금지와 Edge Functions 중계를 한 장으로 설명합니다.",
    ], 780, fnt=F["small"], gap=16)
    card(d, (972, 220, 1836, 914), "다음에 붙일 것")
    bullet_block(d, 1006, 304, [
        "실데이터 적재와 검증 로그를 더 촘촘히 남깁니다.",
        "수율 경고와 대응 지침을 더 명확하게 묶습니다.",
        "보고서 추출과 재색인 자동화를 추가합니다.",
    ], 760, fnt=F["small"], gap=16)
    paste_fit(im, crop(source[14], (350, 180, 1810, 940)), (1006, 620, 1808, 862))
    pages.append(im)

    return pages


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    pages = build_pages()
    page_dir = OUT_DIR / "pages"
    page_dir.mkdir(exist_ok=True)
    for i, page_img in enumerate(pages, 1):
        page_img.save(page_dir / f"rebuilt_page_{i:02d}.jpg", quality=95)
    pages[0].save(PDF_OUT, save_all=True, append_images=pages[1:], resolution=144.0)
    print(PDF_OUT)
    print(f"pages={len(pages)}")


if __name__ == "__main__":
    main()
