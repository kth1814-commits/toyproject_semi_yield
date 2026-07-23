from __future__ import annotations

import io
from pathlib import Path
from typing import Iterable

import pandas as pd
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader


ROOT = Path(__file__).resolve().parents[1]
SOURCE_PDF = Path(
    r"C:\Users\USER\Documents\SkyworkCode\2026-07-10\draft-b54fdfa5-0b86-446b-ba99-98523d5da7af\semiconductor_yield_rag_portfolio.pdf"
)
OUT_DIR = ROOT / "artifacts" / "portfolio_pdf"
PDF_OUT = OUT_DIR / "semiconductor_yield_rag_portfolio_rebuilt.pdf"
PAGE_W, PAGE_H = 1920, 1080

BG = (244, 248, 252)
CARD = (255, 255, 255)
INK = (13, 27, 47)
MUTED = (87, 99, 116)
LINE = (212, 221, 230)
BLUE = (38, 106, 184)
TEAL = (15, 127, 117)
GREEN = (18, 139, 120)
RED = (229, 63, 72)
YELLOW = (181, 138, 11)
PALE_GREEN = (209, 246, 226)
PALE_RED = (250, 218, 222)
PALE_YELLOW = (252, 241, 192)


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    path = r"C:\Windows\Fonts\malgunbd.ttf" if bold else r"C:\Windows\Fonts\malgun.ttf"
    return ImageFont.truetype(path, size)


F = {
    "eyebrow": font(28, True),
    "title": font(62, True),
    "h2": font(34, True),
    "h3": font(26, True),
    "body": font(25),
    "small": font(20),
    "tiny": font(16),
    "num": font(34, True),
    "metric": font(42, True),
}


def rounded(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], radius: int = 22, fill=CARD, outline=LINE, width: int = 2):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def text(draw: ImageDraw.ImageDraw, xy: tuple[int, int], value: str, fill=INK, fnt=None, anchor=None):
    draw.text(xy, value, fill=fill, font=fnt or F["body"], anchor=anchor)


def text_w(draw: ImageDraw.ImageDraw, value: str, fnt) -> int:
    if not value:
        return 0
    return int(draw.textbbox((0, 0), value, font=fnt)[2])


def wrap(draw: ImageDraw.ImageDraw, value: str, fnt, max_width: int) -> list[str]:
    lines: list[str] = []
    for para in value.split("\n"):
        words = para.split(" ")
        current = ""
        for word in words:
            candidate = word if not current else f"{current} {word}"
            if text_w(draw, candidate, fnt) <= max_width:
                current = candidate
            else:
                if current:
                    lines.append(current)
                current = word
        if current:
            lines.append(current)
    return lines


def para(draw: ImageDraw.ImageDraw, x: int, y: int, value: str, max_width: int, fnt=None, fill=MUTED, line_gap: int = 10) -> int:
    fnt = fnt or F["body"]
    for line in wrap(draw, value, fnt, max_width):
        text(draw, (x, y), line, fill=fill, fnt=fnt)
        y += fnt.size + line_gap
    return y


def bullets(draw: ImageDraw.ImageDraw, x: int, y: int, items: Iterable[str], max_width: int, fnt=None, gap: int = 26) -> int:
    fnt = fnt or F["body"]
    for item in items:
        draw.ellipse((x, y + 10, x + 12, y + 22), fill=GREEN)
        y = para(draw, x + 34, y, item, max_width - 34, fnt=fnt, fill=INK, line_gap=8)
        y += gap
    return y


def header(draw: ImageDraw.ImageDraw, section: str, title: str, page_no: int):
    text(draw, (84, 66), section.upper(), fill=BLUE, fnt=F["eyebrow"])
    text(draw, (84, 114), title, fill=INK, fnt=F["title"])
    text(draw, (1795, 84), f"{page_no:02d}", fill=TEAL, fnt=F["num"], anchor="ra")


def footer(draw: ImageDraw.ImageDraw):
    text(draw, (84, 1038), "Toy Project Portfolio | Semiconductor Yield RAG System", fill=(128, 138, 148), fnt=F["small"])


def new_page(section: str, title: str, page_no: int) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    im = Image.new("RGB", (PAGE_W, PAGE_H), BG)
    draw = ImageDraw.Draw(im)
    header(draw, section, title, page_no)
    footer(draw)
    return im, draw


def card(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], title: str | None = None):
    rounded(draw, box)
    if title:
        text(draw, (box[0] + 28, box[1] + 30), title, fnt=F["h2"])


def panel(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], title: str, items: Iterable[str]):
    card(draw, box, title)
    bullets(draw, box[0] + 24, box[1] + 84, items, box[2] - box[0] - 48, fnt=F["small"], gap=15)


def chip(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], label: str, fill=(238, 244, 250), ink=INK):
    rounded(draw, box, radius=18, fill=fill, outline=LINE, width=1)
    text(draw, ((box[0] + box[2]) // 2, (box[1] + box[3]) // 2 - 1), label, fill=ink, fnt=F["small"], anchor="mm")


def table_card(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    headers: list[str],
    rows: list[list[str]],
    col_widths: list[int] | None = None,
):
    card(draw, box)
    x1, y1, x2, y2 = box
    cols = len(headers)
    if col_widths is None:
        col_widths = [(x2 - x1 - 48) // cols] * cols
    header_y = y1 + 18
    for i, head in enumerate(headers):
        text(draw, (x1 + 24 + sum(col_widths[:i]), header_y), head, fnt=F["small"], fill=BLUE)
    draw.line((x1 + 24, y1 + 56, x2 - 24, y1 + 56), fill=LINE, width=2)
    row_y = y1 + 74
    for row in rows:
        row_h = 0
        cell_lines: list[list[str]] = []
        for i, cell in enumerate(row):
            lines = wrap(draw, cell, F["small"], col_widths[i] - 24)
            cell_lines.append(lines)
            row_h = max(row_h, len(lines) * (F["small"].size + 7))
        row_h = max(row_h, 40)
        for i, cell in enumerate(row):
            x = x1 + 24 + sum(col_widths[:i])
            cy = row_y
            for line in cell_lines[i]:
                text(draw, (x, cy), line, fnt=F["small"], fill=INK)
                cy += F["small"].size + 7
        row_y += row_h + 12


def paste_fit(base: Image.Image, img: Image.Image, box: tuple[int, int, int, int], radius: int = 16):
    x1, y1, x2, y2 = box
    bw, bh = x2 - x1, y2 - y1
    src = img.convert("RGB")
    src.thumbnail((bw, bh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (bw, bh), CARD)
    px = (bw - src.width) // 2
    py = (bh - src.height) // 2
    canvas.paste(src, (px, py))
    mask = Image.new("L", (bw, bh), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle((0, 0, bw, bh), radius=radius, fill=255)
    base.paste(canvas, (x1, y1), mask)


def extract_page_images() -> list[Image.Image]:
    reader = PdfReader(str(SOURCE_PDF))
    result: list[Image.Image] = []
    for page in reader.pages:
        img_obj = page.images[0]
        result.append(Image.open(io.BytesIO(img_obj.data)).convert("RGB"))
    return result


def crop(page: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    return page.crop(box)


def load_stats() -> dict[str, str]:
    df = pd.read_csv(ROOT / "dataset" / "semiconductor_yield_forecasting_data.csv")
    return {
        "rows": f"{len(df):,}",
        "cols": str(len(df.columns)),
        "lots": str(df["lot_id"].nunique()),
        "wafers": str(df["wafer_id"].nunique()),
        "date": f"{df['process_date'].min()} ~ {df['process_date'].max()}",
        "yield_mean": f"{df['yield'].mean() * 100:.1f}%",
        "yield_max": f"{df['yield'].max() * 100:.1f}%",
        "yield_min": f"{df['yield'].min() * 100:.1f}%",
        "defect_mean": f"{df['defect_density'].mean():.3f}",
        "cd_mean": f"{df['critical_dimension'].mean():.2f}",
        "vth_mean": f"{df['vth'].mean():.3f}",
        "res_mean": f"{df['resistance'].mean():.2f}",
    }


def metric_card(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], label: str, value: str):
    rounded(draw, box)
    text(draw, (box[0] + 24, box[1] + 24), label, fill=MUTED, fnt=F["small"])
    max_width = box[2] - box[0] - 48
    value_lines = value.split("\n")
    value_font = font(34, True) if len(value_lines) > 1 else F["metric"]
    while value_font.size > 26 and any(text_w(draw, line, value_font) > max_width for line in value_lines):
        value_font = font(value_font.size - 2, True)
    y = box[1] + 64
    for line in value_lines:
        text(draw, (box[0] + 24, y), line, fill=INK, fnt=value_font)
        y += value_font.size + 8


def flow_box(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], title: str, desc: str, accent=False):
    card(draw, box)
    text(draw, (box[0] + 28, box[1] + 34), title, fill=TEAL if accent else INK, fnt=F["h3"])
    para(draw, box[0] + 28, box[1] + 78, desc, box[2] - box[0] - 56, fnt=F["small"], fill=MUTED, line_gap=7)


def arrow(draw: ImageDraw.ImageDraw, x: int, y: int):
    draw.line((x, y, x + 46, y), fill=TEAL, width=8)
    draw.polygon([(x + 46, y), (x + 28, y - 14), (x + 28, y + 14)], fill=TEAL)


def draw_bar(draw: ImageDraw.ImageDraw, x: int, y: int, label: str, value: float, color=TEAL):
    text(draw, (x, y), label, fnt=F["small"], fill=INK)
    draw.rounded_rectangle((x + 190, y + 8, x + 540, y + 24), radius=8, fill=(228, 235, 243))
    draw.rounded_rectangle((x + 190, y + 8, x + 190 + int(350 * value), y + 24), radius=8, fill=color)
    text(draw, (x + 565, y - 4), f"{value:.2f}", fnt=F["small"], fill=INK)


def build_pages() -> list[Image.Image]:
    source = extract_page_images()
    stats = load_stats()
    pages: list[Image.Image] = []

    # 01 Cover
    im, d = new_page("Portfolio Project", "반도체 수율 RAG 분석 시스템", 1)
    para(
        d,
        88,
        194,
        "웨이퍼 단위 공정 데이터와 품질 데이터를 바탕으로 수율 위험을 계산하고, 검색 기반 AI 답변으로 원인과 대응을 빠르게 찾는 토이 프로젝트입니다.",
        980,
        fnt=F["body"],
        fill=MUTED,
    )
    for x, (label, value) in zip(
        [88, 390, 692, 994, 1296],
        [
            ("주제", "반도체 수율 RAG 분석"),
            ("목적", "수율 위험과 원인 탐색"),
            ("데이터", "1,250개 웨이퍼"),
            ("도구", "React / Supabase"),
            ("AI", "Pinecone / Gemini"),
        ],
    ):
        chip(d, (x, 328, x + 264, 420), label, fill=(236, 244, 250), ink=BLUE)
        text(d, (x + 20, 446), value, fnt=F["h3"])
    card(d, (88, 534, 1836, 900), "프로젝트 요약")
    para(
        d,
        120,
        614,
        "Lot/웨이퍼 조회 - 수율 위험 계산 - 문서 검색 - AI 질의응답 - 이상 지표 확인",
        1620,
        fnt=F["h2"],
        fill=INK,
    )
    para(
        d,
        120,
        700,
        "브라우저는 공개 가능한 Supabase 설정만 사용하고, Pinecone과 Gemini 호출은 Edge Functions가 중계하도록 구성했습니다.",
        1600,
        fnt=F["body"],
        fill=MUTED,
    )
    chip(d, (120, 800, 338, 856), "React")
    chip(d, (356, 800, 610, 856), "Supabase")
    chip(d, (628, 800, 904, 856), "Edge Functions")
    chip(d, (922, 800, 1182, 856), "Pinecone")
    chip(d, (1200, 800, 1424, 856), "Gemini")
    pages.append(im)

    # 02 System Architecture
    im, d = new_page("System Architecture", "시스템 아키텍처", 2)
    card(d, (84, 206, 560, 592), "목적")
    bullets(
        d,
        120,
        300,
        [
            "반도체 수율 RAG 분석 시스템의 주요 구성 요소와 보안 경계를 정의합니다.",
            "Lot/웨이퍼 단위 공정 데이터와 품질 데이터를 안정적으로 저장하고 조회합니다.",
            "수율 위험, Pass/Fail 리스크, 주요 이상 지표를 빠르게 파악하도록 돕습니다.",
        ],
        394,
        fnt=F["small"],
        gap=18,
    )
    card(d, (84, 628, 560, 916), "포함 범위")
    bullets(
        d,
        120,
        710,
        [
            "1,250개 웨이퍼 단위 공정·품질·결함 데이터 저장 및 조회",
            "Lot/웨이퍼별 수율, CD, Vth, 결함 밀도, Pass/Fail 조회",
            "규칙 기반 수율 위험 점수 산출과 오류 안내",
        ],
        394,
        fnt=F["small"],
        gap=16,
    )
    flow = [
        ("React Frontend", "조회 화면, 지표 시각화, AI 질의 입력"),
        ("Supabase Postgres", "공정·품질·결함 데이터 저장"),
        ("Edge Functions", "데이터 upsert, 위험 점수, RAG 라우팅"),
        ("Pinecone", "문서 벡터 검색"),
        ("Gemini API", "근거 기반 원인 분석 생성"),
    ]
    for i, (name, desc) in enumerate(flow):
        x = 644 + i * 246
        flow_box(d, (x, 218, x + 208, 372), name, desc, accent=name == "Edge Functions")
        if i < len(flow) - 1:
            arrow(d, x + 214, 294)
    card(d, (644, 402, 1836, 914), "구성 요소별 책임")
    table_card(
        d,
        (670, 444, 1810, 884),
        ["구성 요소", "책임", "접근 가능한 데이터/비밀"],
        [
            ["React Frontend", "Lot/웨이퍼 조회 화면, 지표 시각화, 위험 점수 표시, AI 질의 입력, 결과 표시", "공개 가능한 Supabase 설정값, 사용자 세션, 화면 표시 데이터"],
            ["Supabase Postgres", "1,250개 웨이퍼 기준 데이터, 위험 점수, 동기화 상태, 질의 로그 저장", "웨이퍼 공정/품질/결함 데이터, RLS 정책 적용 데이터"],
            ["Supabase Edge Functions", "데이터 upsert, 위험 점수 계산, RAG 라우팅, Pinecone 검색, Gemini 호출, 재시도 처리", "Supabase service role key, Pinecone API key, Gemini API key"],
            ["Pinecone", "수율 분석 보고서, 1차 프로젝트 PDF, 공정 매뉴얼, 대응 지침의 벡터 검색", "문서 임베딩, 문서 메타데이터"],
            ["Gemini API", "검색 결과와 웨이퍼 컨텍스트를 기반으로 원인 분석 및 대응 답변 생성", "Edge Functions가 전달한 최소 컨텍스트"],
        ],
        col_widths=[220, 400, 480],
    )
    pages.append(im)

    # 03 Risk Score
    im, d = new_page("Risk Score", "수율 위험 점수", 3)
    card(d, (84, 206, 590, 504), "계산 목적")
    bullets(
        d,
        120,
        300,
        [
            "공정 엔지니어와 YIE 담당자가 Lot/웨이퍼의 수율 저하 위험을 빠르게 비교하기 위한 규칙 기반 점수입니다.",
            "초기 버전은 1차 프로젝트의 상관관계와 모델링 결과를 참고해 주요 변수 편차와 임계값 위반을 가중합으로 계산합니다.",
        ],
        410,
        fnt=F["small"],
        gap=18,
    )
    card(d, (84, 542, 590, 914), "점수 해석")
    table_card(
        d,
        (110, 596, 564, 830),
        ["점수", "등급", "의미"],
        [
            ["0~39", "Low", "즉시 조치 필요성이 낮음"],
            ["40~69", "Medium", "원인 후보 확인 및 모니터링 필요"],
            ["70~100", "High", "수율 저하 가능성이 높아 우선 분석 필요"],
        ],
        col_widths=[110, 120, 250],
    )
    card(d, (644, 206, 1836, 914), "수율 위험 분석 화면")
    shot = crop(source[10], (650, 170, 1830, 980))
    paste_fit(im, shot, (680, 244, 1800, 884))
    chip(d, (706, 892, 860, 944), "CD")
    chip(d, (878, 892, 1010, 944), "Vth")
    chip(d, (1026, 892, 1268, 944), "defect density")
    chip(d, (1284, 892, 1450, 944), "resistance")
    chip(d, (1466, 892, 1684, 944), "process drift")
    pages.append(im)

    # 04 Pinecone Indexing
    im, d = new_page("Pinecone Indexing", "공정 수율 분석 문서의 Pinecone 벡터 인덱싱", 4)
    card(d, (84, 206, 614, 914), "인덱싱 대상")
    panel(
        d,
        (110, 262, 588, 426),
        "1차 수율 분석 보고서",
        [
            "예시: `dataset/yield.pdf`",
            "용도: 1차 EDA, 모델링 결과, 변수 후보 검색",
        ],
    )
    panel(
        d,
        (110, 438, 588, 602),
        "공정 매뉴얼",
        [
            "예시: 식각, 노광, 증착, 이온주입 점검 지침",
            "용도: 원인 분석 및 대응 지침 검색",
        ],
    )
    panel(
        d,
        (110, 614, 588, 778),
        "수율 저하 리포트",
        [
            "예시: 과거 Lot별 원인 분석 보고서",
            "용도: 유사 사례 검색",
        ],
    )
    card(d, (84, 774, 614, 914), "인덱싱 흐름")
    para(
        d,
        120,
        842,
        "문서 추출 후 chunk와 metadata를 정리합니다.\n임베딩을 생성해 Pinecone index에 upsert합니다.",
        410,
        fnt=F["tiny"],
        fill=INK,
        line_gap=6,
    )
    flow = [("Docs", "PDF / Markdown / Manual"), ("Extract", "텍스트 추출"), ("Chunk", "문서 분할"), ("Embed", "임베딩 생성"), ("Pinecone", "벡터 인덱스")]
    for i, (name, desc) in enumerate(flow):
        x = 688 + i * 218
        flow_box(d, (x, 218, x + 188, 372), name, desc, accent=name == "Pinecone")
        if i < len(flow) - 1:
            arrow(d, x + 194, 294)
    card(d, (688, 402, 1836, 914), "검색 근거 이미지")
    shot = crop(source[12], (500, 220, 1710, 900))
    paste_fit(im, shot, (714, 448, 1810, 884))
    pages.append(im)

    # 05 RAG Q&A
    im, d = new_page("RAG Q&A", "RAG AI 질의응답", 5)
    card(d, (84, 206, 574, 560), "질문 유형 분류")
    table_card(
        d,
        (110, 258, 548, 500),
        ["질문 유형", "예시", "처리 방식"],
        [
            ["수치 질문", "LOT_0001의 평균 수율은?", "Supabase SQL 정형 조회"],
            ["수율 저하 원인/사례 질문", "CD 편차가 큰 경우의 과거 원인은?", "Pinecone 검색 후 Gemini 통합 답변"],
        ],
        col_widths=[118, 180, 110],
    )
    card(d, (84, 588, 574, 914), "통합 규칙")
    bullets(
        d,
        120,
        674,
        [
            "수치 질문이면 정형 조회만 수행합니다.",
            "원인/사례 질문이면 문서 검색과 요약 답변을 함께 수행합니다.",
            "두 유형이 섞이면 SQL 결과와 검색 결과를 함께 Gemini에 전달합니다.",
        ],
        410,
        fnt=F["small"],
        gap=16,
    )
    card(d, (614, 206, 1836, 914), "질의응답 예시")
    shot = crop(source[11], (430, 170, 1830, 980))
    paste_fit(im, shot, (646, 244, 1806, 884))
    chip(d, (652, 892, 786, 944), "Classify")
    chip(d, (802, 892, 964, 944), "SQL")
    chip(d, (980, 892, 1214, 944), "Pinecone Search")
    chip(d, (1230, 892, 1410, 944), "Gemini")
    chip(d, (1426, 892, 1690, 944), "Combined Answer")
    pages.append(im)

    return pages


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    pages = build_pages()
    image_dir = OUT_DIR / "pages"
    image_dir.mkdir(exist_ok=True)
    for i, page in enumerate(pages, 1):
        page.save(image_dir / f"rebuilt_page_{i:02d}.jpg", quality=95)
    pages[0].save(PDF_OUT, save_all=True, append_images=pages[1:], resolution=144.0)
    print(PDF_OUT)
    print(f"pages={len(pages)}")


if __name__ == "__main__":
    main()
