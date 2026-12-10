/**
 * 请求缓存控制（页面层唯一入口）。
 *
 * `request()` 默认对列表/详情类 GET 走 SWR 缓存；页面上的「重新加载 / 刷新」按钮
 * 语义是"我要最新数据"，必须显式绕过缓存，否则 30s 内会直接回放旧值让用户以为
 * 刷新失效。视图不要直接 import services/_architecture 深路径，统一从这里取。
 */

import { invalidateCachePath } from '../services/_architecture/core/requestCache.js'

/**
 * 按 URL 前缀失效缓存，下一次同前缀请求会真正走网络。
 *
 * @param {string} pathPrefix 例：'/warnings'（会连带失效 /warnings/1 等子路径）
 * @returns {number} 被移除的缓存条目数
 */
export function invalidateRequestCache(pathPrefix) {
  return invalidateCachePath(pathPrefix)
}
