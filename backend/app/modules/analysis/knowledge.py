"""把 runbook（Markdown）切成段落（純函式）。"""

from dataclasses import dataclass

KEYWORDS_PREFIX = "適用："


@dataclass(frozen=True)
class Chunk:
    doc: str
    title: str
    keywords: str
    content: str


def split_sections(doc: str, markdown: str) -> list[Chunk]:
    """依「## 標題」切段。「適用：」那一行是整份文件的關鍵字，每一段都帶上，檢索時比較容易命中。"""
    lines = markdown.splitlines()
    marked = [line for line in lines if line.startswith(KEYWORDS_PREFIX)]
    keywords = marked[0].removeprefix(KEYWORDS_PREFIX).strip() if marked else ""
    chunks: list[Chunk] = []
    title: str | None = None
    body: list[str] = []

    def flush() -> None:
        content = "\n".join(body).strip()
        if title and content:
            chunks.append(Chunk(doc, title, keywords, content))

    for line in lines:
        if line.startswith("## "):
            flush()
            title, body = line[3:].strip(), []
        elif title is not None:
            body.append(line)
    flush()
    return chunks
