"""
多模态融合 API 路由
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.models.fusion_engine import FusionEngine, ModalScore, get_fusion_engine
from app.models.fusion_store import KNOWN_MODALS, empty_state, get_fusion_store

# R3：同 drift.py —— 此前从未在 main.py 注册，且前缀 /multimodal 与项目
# 约定的 /api/ai 不符。改为 /api/ai/multimodal 并注册，端点才可达。
router = APIRouter(prefix="/api/ai/multimodal", tags=["multimodal"])


class FuseRequest(BaseModel):
    """融合请求"""
    eventId: str
    modals: List[str]  # 启用的模态列表
    location: Optional[Dict[str, float]] = None  # {lng, lat}
    timeRange: Optional[str] = "24h"
    # 各模态评分数据
    satelliteData: Optional[Dict[str, Any]] = None
    forecastData: Optional[Dict[str, Any]] = None
    socialMediaData: Optional[Dict[str, Any]] = None
    deviceData: Optional[Dict[str, Any]] = None


class FuseResponse(BaseModel):
    """融合响应"""
    eventId: str
    fusedScore: float
    level: str
    levelColor: str
    confidence: float
    contributions: Dict[str, float]
    explanation: str
    modalDetails: Dict[str, Any]
    createdAt: str


class InsightRequest(BaseModel):
    """研判/刷新请求"""
    eventId: str
    refresh: bool = False
    #: 刷新时使用该灾害类型的权重配置（对应 PUT /weights/{disasterType}）
    disasterType: Optional[str] = None



@router.post("/fuse", response_model=FuseResponse)
async def fuse_modals(request: FuseRequest) -> FuseResponse:
    """
    多模态融合

    将卫星影像、时序预测、社交媒体舆情、设备数据等多个模态融合，
    输出综合风险评分和各模态贡献度。
    """
    engine = get_fusion_engine()

    modal_scores: Dict[str, ModalScore] = {}

    # 处理卫星影像
    if "satellite" in request.modals and request.satelliteData:
        data = request.satelliteData
        modal_scores["satellite"] = ModalScore(
            modal="satellite",
            score=data.get("score", 0),
            confidence=data.get("confidence", 0.5),
            details=data
        )

    # 处理时序预测
    if "forecast" in request.modals and request.forecastData:
        data = request.forecastData
        modal_scores["forecast"] = ModalScore(
            modal="forecast",
            score=data.get("score", 0),
            confidence=data.get("confidence", 0.5),
            details=data
        )

    # 处理社交媒体
    if "social_media" in request.modals and request.socialMediaData:
        data = request.socialMediaData
        modal_scores["social_media"] = ModalScore(
            modal="social_media",
            score=data.get("score", 0),
            confidence=data.get("confidence", 0.5),
            details=data
        )

    # 处理设备数据
    if "device" in request.modals and request.deviceData:
        data = request.deviceData
        modal_scores["device"] = ModalScore(
            modal="device",
            score=data.get("score", 0),
            confidence=data.get("confidence", 0.5),
            details=data
        )

    if not modal_scores:
        raise HTTPException(status_code=400, detail="未提供有效的模态数据")

    result = engine.fuse(modal_scores, request.eventId)

    return FuseResponse(
        eventId=result.event_id,
        fusedScore=result.fused_score,
        level=result.level,
        levelColor=engine._score_to_color(result.level),
        confidence=result.confidence,
        contributions=result.contributions,
        explanation=result.explanation,
        modalDetails=result.modal_details,
        createdAt=result.created_at
    )


def _store_hint() -> str:
    """空态提示：说明结果从哪来、为什么会空，避免前端把空态当 0 分。"""
    return (
        "融合结果库还没有该事件记录。请先 POST /api/ai/multimodal/fuse 提交各模态评分；"
        "结果会持久化到 models/fusion/fusion_results.jsonl，服务重启后可读"
    )


@router.get("/insight/{event_id}")
async def get_insight(event_id: str) -> Dict[str, Any]:
    """获取融合研判：返回该事件最近一次真实融合结果。"""
    store = get_fusion_store()
    record = store.latest(event_id)
    if not record:
        return empty_state(event_id, _store_hint())

    engine = get_fusion_engine()
    return {
        "eventId": event_id,
        "available": True,
        "dataSource": "fusion_store",
        "fusedScore": record.get("fusedScore"),
        "level": record.get("level"),
        "levelColor": engine._score_to_color(record.get("level", "LOW")),
        "confidence": record.get("confidence"),
        "contributions": record.get("contributions", {}),
        "explanation": record.get("explanation", ""),
        "modalDetails": record.get("modalDetails", {}),
        "weights": record.get("weights", {}),
        "createdAt": record.get("createdAt"),
        "savedAt": record.get("savedAt"),
        "historyCount": len(store.history(event_id)),
    }


@router.get("/contributions/{event_id}")
async def get_contributions(event_id: str) -> Dict[str, Any]:
    """获取贡献度详情：权重与被融合的模态分数都来自真实记录。"""
    record = get_fusion_store().latest(event_id)
    if not record:
        return empty_state(event_id, _store_hint())

    weights = record.get("weights", {}) or {}
    modal_scores = record.get("modalScores", {}) or {}
    contributions = record.get("contributions", {}) or {}
    return {
        "eventId": event_id,
        "available": True,
        "dataSource": "fusion_store",
        "contributions": {
            modal: {
                "weight": weights.get(modal),
                "contribution": contributions.get(modal),
                "score": (modal_scores.get(modal) or {}).get("score"),
                "confidence": (modal_scores.get(modal) or {}).get("confidence"),
            }
            for modal in modal_scores
        },
        "createdAt": record.get("createdAt"),
    }


@router.post("/refresh")
async def refresh_insight(request: InsightRequest) -> Dict[str, Any]:
    """用该事件上次的模态输入**真正重算**一次融合。

    权重可以在 PUT /weights/{disasterType} 调整后再刷新，分数会随之变化；
    没有历史模态输入时返回空态，不编造「刷新成功」。
    """
    store = get_fusion_store()
    record = store.latest(request.eventId)
    if not record or not record.get("modalScores"):
        return {
            "eventId": request.eventId,
            "status": "no_data",
            "refreshed": False,
            **empty_state(request.eventId, _store_hint()),
        }

    modal_scores = {
        modal: ModalScore(
            modal=modal,
            score=float(data.get("score", 0)),
            confidence=float(data.get("confidence", 0.5)),
            details=data.get("details") or {},
        )
        for modal, data in record["modalScores"].items()
    }

    # 指定灾害类型时用该类型的权重配置，否则沿用默认权重
    disaster_type = getattr(request, "disasterType", None) or "default"
    weights = store.get_weights(disaster_type, FusionEngine.DEFAULT_WEIGHTS)
    engine = get_fusion_engine(weights)
    result = engine.fuse(modal_scores, request.eventId)

    return {
        "eventId": request.eventId,
        "status": "success",
        "refreshed": True,
        "available": True,
        "dataSource": "fusion_store",
        "fusedScore": result.fused_score,
        "level": result.level,
        "levelColor": engine._score_to_color(result.level),
        "confidence": result.confidence,
        "contributions": result.contributions,
        "explanation": result.explanation,
        "modalDetails": result.modal_details,
        "weights": weights,
        "createdAt": result.created_at,
        "basedOn": f"复用 {record.get('createdAt')} 的模态输入重新计算",
    }


class WeightConfigRequest(BaseModel):
    """权重配置请求"""
    disasterType: str
    weights: Dict[str, float]


@router.get("/weights/{disaster_type}")
async def get_weights(disaster_type: str) -> Dict[str, Any]:
    """获取某灾害类型的融合权重（优先读持久化配置，否则默认权重）。"""
    store = get_fusion_store()
    weights = store.get_weights(disaster_type, FusionEngine.DEFAULT_WEIGHTS)
    return {
        "disasterType": disaster_type,
        "weights": weights,
        "dataSource": "fusion_store",
        "persisted": store.has_custom_weights(disaster_type),
    }


@router.put("/weights/{disaster_type}")
async def update_weights(
    disaster_type: str,
    request: WeightConfigRequest
) -> Dict[str, Any]:
    """更新某灾害类型的融合权重并持久化（真正生效，不只是回显）。"""
    unknown = sorted(set(request.weights) - set(KNOWN_MODALS))
    if unknown:
        raise HTTPException(
            status_code=400,
            detail=f"未知模态: {unknown}，可用模态为 {list(KNOWN_MODALS)}",
        )
    invalid = {k: v for k, v in request.weights.items() if v < 0 or v > 1}
    if invalid:
        raise HTTPException(status_code=400, detail=f"权重必须在 [0,1] 区间: {invalid}")
    if sum(request.weights.values()) <= 0:
        raise HTTPException(status_code=400, detail="权重之和必须大于 0")

    saved = get_fusion_store().set_weights(disaster_type, request.weights)
    return {
        "disasterType": disaster_type,
        "weights": saved,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "persisted": True,
        "dataSource": "fusion_store",
    }
