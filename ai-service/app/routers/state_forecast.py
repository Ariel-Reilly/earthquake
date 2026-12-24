"""未来状态预测路由：POST /api/ai/state-forecast

把“上传数据”收口成一个可用结论：输入最近 30 天日位移速率（可选降雨/库水位，
可选已上传图片的检测结果），输出未来 7 日位移趋势 + 未来 7 日累计位移是否达到
5 mm 高风险事件的概率与红/橙/黄/绿状态。
"""
from __future__ import annotations

from datetime import date, datetime
from typing import List, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field, field_validator

from app.models.lstm_model import get_forecaster
from app.models.state_risk_model import RISK_LABELS, get_state_risk_model

router = APIRouter(prefix="/api/ai", tags=["state-forecast"])

_ORDER = {"green": 0, "yellow": 1, "orange": 2, "red": 3}


def _max_level(a: str, b: Optional[str]) -> str:
    if b is None:
        return a
    return a if _ORDER.get(a, 0) >= _ORDER.get(b, 0) else b


def _image_evidence(detections: List[dict]) -> Optional[dict]:
    """规则口径（非训练模型）：高置信滑坡/裂缝图片至少抬升到橙色，>=0.85 抬升到红色。"""
    if not detections:
        return None
    best = "green"; top = 0.0; top_cls = None
    for d in detections:
        cls = str(d.get("class_name", "")).lower()
        try:
            conf = float(d.get("confidence", 0.0))
        except Exception:
            continue
        if cls not in ("crack", "landslide"):
            continue
        if conf > top:
            top, top_cls = conf, cls
        if conf >= 0.85:
            best = _max_level(best, "red")
        elif conf >= 0.60:
            best = _max_level(best, "orange")
    return {"rule": "image-detection-threshold", "risk_level": best, "top_class": top_cls,
            "top_confidence": round(top, 4)}


class ImageDetection(BaseModel):
    class_name: str
    confidence: float = Field(ge=0, le=1)


class StateForecastRequest(BaseModel):
    device_code: str = Field(min_length=1, max_length=64)
    displacement_history: List[float] = Field(min_length=7, max_length=240,
                                               description="最近 N 天日位移速率（mm/day），按时间升序，建议 >=30 天")
    rainfall_history: Optional[List[float]] = Field(default=None, max_length=240, description="最近 N 天日降雨（mm）")
    water_level_history: Optional[List[float]] = Field(default=None, max_length=240, description="最近 N 天库水位/水位（m）")
    date: Optional[str] = Field(default=None, description="观测截止日 YYYY-MM-DD；缺省用服务器当天")
    image_detections: List[ImageDetection] = Field(default_factory=list, description="可选：图片检测结果")
    horizon: int = Field(default=7, ge=1, le=7, description="未来步数，最多 7 天")

    @field_validator("displacement_history")
    @classmethod
    def check_disp(cls, v: List[float]) -> List[float]:
        if any(x != x or abs(x) == float("inf") for x in v):
            raise ValueError("displacement_history 不能包含 NaN/Inf")
        return v


class StateForecastResponse(BaseModel):
    device_code: str
    as_of: str
    risk_level: str
    risk_label: str
    probability: float = Field(ge=0, le=1)
    time_series_risk: str
    image_risk: Optional[str] = None
    predicted_7d_displacement_mm: float
    predictions: List[float]
    horizon: int
    forecast_model: str
    forecast_mock: bool
    state_model: str
    state_mock: bool
    degraded_fields: List[str] = Field(default_factory=list)
    image_evidence: Optional[dict] = None
    prediction_note: str = "predicted_7d_displacement_mm 为 LSTM 对日位移速率的 7 日求和，仅作趋势参考；风险等级由 state-risk-xgb 的未来 7 日高风险事件概率（叠加图片阈值规则）决定。"
    message: str = "ok"


@router.get("/state-forecast/meta")
def state_forecast_meta():
    return get_state_risk_model().info()


@router.post("/state-forecast", response_model=StateForecastResponse)
def state_forecast(req: StateForecastRequest):
    as_of = req.date or datetime.now().date().isoformat()
    try:
        d = date.fromisoformat(as_of)
    except ValueError:
        d = datetime.now().date(); as_of = d.isoformat()
    degraded = []
    rain = req.rainfall_history
    level = req.water_level_history
    if rain is None or len(rain) == 0:
        degraded.append("rainfall_history")
    if level is None or len(level) == 0:
        degraded.append("water_level_history")

    sr = get_state_risk_model().predict(
        req.displacement_history, rain, level, day_of_year=d.timetuple().tm_yday,
    )
    fc = get_forecaster().predict(req.displacement_history, req.horizon)
    preds = [float(x) for x in fc.get("predictions", [])[:req.horizon]]
    predicted_7d = round(float(sum(preds)), 4)

    img = _image_evidence([x.model_dump() for x in req.image_detections])
    final = _max_level(sr["risk_level"], img["risk_level"] if img else None)
    return StateForecastResponse(
        device_code=req.device_code, as_of=as_of,
        risk_level=final, risk_label=RISK_LABELS[final],
        probability=sr["probability"],
        time_series_risk=sr["risk_level"], image_risk=img["risk_level"] if img else None,
        predicted_7d_displacement_mm=predicted_7d, predictions=preds, horizon=req.horizon,
        forecast_model=fc.get("model", "lstm-displacement"), forecast_mock=bool(fc.get("mock", False)),
        state_model=sr["model"], state_mock=bool(sr["mock"]),
        degraded_fields=degraded, image_evidence=img,
    )