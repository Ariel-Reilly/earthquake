"""
漂移监控 API 路由
"""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.models.drift_monitor import DriftMonitor, get_drift_monitor
from app.training.retrain_jobs import get_retrain_registry

# R3：本模块此前从未在 main.py 注册，且前缀为 /drift，
# 与项目约定的 /api/ai 不符（后端 AiController 按 /api/ai/drift 调用）。
# 改为 /api/ai/drift 并在 main.py 注册，端点才可达。
# 注意：本模块的 /detect 是 /api/ai/drift/detect，
# 与 detection.py 的 /api/ai/detect 不冲突。
router = APIRouter(prefix="/api/ai/drift", tags=["drift"])


class DetectRequest(BaseModel):
    """漂移检测请求"""
    modelId: str
    currentData: List[Dict[str, float]]


class DetectResponse(BaseModel):
    """漂移检测响应"""
    modelId: str
    overallStatus: str
    features: Dict[str, Any]
    recommendation: str
    detectedAt: str
    #: 实际参与比较的特征数；0 表示没有比较过，前端不得当作"无漂移"
    comparedFeatures: int = 0
    #: 没有基线/样本不足时为空列表，便于前端区分"有值"和"没测过"
    baselineFeatures: List[str] = []


class RetrainRequest(BaseModel):
    """重训请求"""
    modelId: str
    reason: str
    dataset: Optional[str] = None


class RetrainResponse(BaseModel):
    """重训响应"""
    jobId: str
    status: str
    message: str


class BaselineRequest(BaseModel):
    """基线数据请求"""
    modelId: str
    data: Dict[str, List[float]]
    description: Optional[str] = ""



@router.post("/detect", response_model=DetectResponse)
# R3 P1-15：改为同步 def，FastAPI 自动走线程池（同上）
def detect_drift(request: DetectRequest) -> DetectResponse:
    """
    检测数据漂移

    对输入数据与基线数据进行比较，计算 PSI 和 KS 指标。
    """
    monitor = get_drift_monitor(request.modelId)

    # 转换数据格式
    current_data: Dict[str, List[float]] = {}
    if request.currentData:
        # 假设 currentData 是列表，每项包含多个特征
        for item in request.currentData:
            for key, value in item.items():
                if key not in current_data:
                    current_data[key] = []
                current_data[key].append(float(value))

    result = monitor.detect(current_data)

    return DetectResponse(
        modelId=result.model_id,
        overallStatus=result.overall_status,
        features={
            k: {
                "psi": v.psi,
                "ks": v.ks_stat,
                "p_value": v.p_value,
                "level": v.drift_level,
                "message": v.message
            }
            for k, v in result.features.items()
        },
        recommendation=result.recommendation,
        detectedAt=result.detected_at,
        comparedFeatures=result.compared_features,
        baselineFeatures=list(monitor.baseline_data.keys()),
    )


@router.get("/trend/{model_id}")
async def get_drift_trend(
    model_id: str,
    feature: Optional[str] = None,
    days: int = 30
) -> Dict[str, Any]:
    """
    获取漂移趋势

    Args:
        model_id: 模型 ID
        feature: 可选，指定特征
        days: 趋势天数
    """
    # 漂移历史尚未持久化（二期能力）。此前这里用 hash/取模生成一条假的
    # "近 N 天 PSI 曲线"，前端会把它当真实趋势渲染——数值看似平滑，
    # 实际上与模型毫无关系。改为明确返回"无数据"，页面显示空态。
    return {
        "modelId": model_id,
        "feature": feature,
        "days": days,
        "available": False,
        "reason": "漂移历史尚未持久化，暂无趋势数据",
        "trend": [],
    }


@router.get("/features/{model_id}")
async def get_feature_drift_detail(
    model_id: str,
    feature: str
) -> Dict[str, Any]:
    """
    获取特征漂移详情

    Args:
        model_id: 模型 ID
        feature: 特征名
    """
    monitor = get_drift_monitor(model_id)

    # 此前返回的是硬编码的 mean=45.2/std=12.5 与 psi=0.18，前端无法分辨真假。
    # 现在只回填基线侧的真实统计；当前样本不由本端点提供，故 currentStats/psi
    # 明确为 None，并置 available=false。
    baseline = monitor.baseline_data.get(feature)
    if baseline is None or len(baseline) < DriftMonitor.MIN_SAMPLES:
        return {
            "modelId": model_id,
            "feature": feature,
            "available": False,
            "reason": "该特征没有足够样本的基线数据",
            "baselineStats": None,
            "currentStats": None,
            "psi": None,
            "ks": None,
            "driftLevel": None,
        }

    return {
        "modelId": model_id,
        "feature": feature,
        "available": False,
        "reason": "仅有基线统计，缺少与基线同分布的当前样本，无法计算漂移",
        "baselineStats": {
            "mean": round(float(baseline.mean()), 4),
            "std": round(float(baseline.std()), 4),
            "min": round(float(baseline.min()), 4),
            "max": round(float(baseline.max()), 4),
            "count": int(len(baseline)),
        },
        "currentStats": None,
        "psi": None,
        "ks": None,
        "driftLevel": None,
    }



@router.get("/baseline/{model_id}")
async def get_baseline(model_id: str) -> Dict[str, Any]:
    """
    获取基线数据

    Args:
        model_id: 模型 ID
    """
    monitor = get_drift_monitor(model_id)

    return {
        "modelId": model_id,
        "features": list(monitor.baseline_data.keys()),
        "sampleCounts": {
            k: len(v) for k, v in monitor.baseline_data.items()
        }
    }


@router.post("/baseline")
async def update_baseline(request: BaselineRequest) -> Dict[str, Any]:
    """
    更新基线数据

    Args:
        request: 基线数据
    """
    monitor = get_drift_monitor(request.modelId)
    monitor.update_baseline(request.data, request.description or "")

    return {
        "modelId": request.modelId,
        "status": "success",
        "message": "基线数据已更新"
    }



@router.post("/retrain", response_model=RetrainResponse)
async def trigger_retrain(request: RetrainRequest) -> RetrainResponse:
    """
    触发模型重训（v1.8.0：真实执行，不再返回模拟结果）。

    任务在后台线程里跑 `app/training/train_xgboost.py`，立即返回 jobId；
    进度与结果用 GET /api/ai/drift/retrain/{job_id} 查询。
    """
    job = get_retrain_registry().submit(
        model_id=request.modelId,
        reason=request.reason,
        dataset=request.dataset,
    )

    return RetrainResponse(
        jobId=job["jobId"],
        status=job["status"],
        message=f"重训任务已提交，模型: {request.modelId}，原因: {request.reason}",
    )


@router.get("/retrain/{job_id}")
async def get_retrain_status(job_id: str) -> Dict[str, Any]:
    """
    获取重训状态（真实任务状态，非模拟）。

    返回 QUEUED / RUNNING / SUCCEEDED / FAILED 与训练日志、脚本返回码；
    任务不存在时返回 404，而不是编造一个 45% 的假进度。
    """
    job = get_retrain_registry().get(job_id)
    if job is None:
        raise HTTPException(
            status_code=404,
            detail=(
                f"重训任务不存在: {job_id}。"
                "任务表是进程内的，服务重启或多副本部署时会丢失，可用 /api/ai/drift/retrain 重新提交"
            ),
        )
    return job
