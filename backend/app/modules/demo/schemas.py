from app.shared.schemas import CamelModel


class DemoStatus(CamelModel):
    enabled: bool = True
    now: str
