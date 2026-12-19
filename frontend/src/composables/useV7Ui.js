import { reactive } from 'vue'

/**
 * v7 风格的全局交互反馈：确认框 / 输入框（Promise 化）。
 * 由 MainLayout 中挂载一次的 <V7Overlay /> 渲染；页面里直接 await 使用。
 */
export const v7UiState = reactive({
  confirm: null, // { title, text, ok, cancel, danger, resolve }
  ask: null, // { title, label, placeholder, value, ok, cancel, resolve }
})

/** 确认框：返回 true / false */
export function v7Confirm(opts = {}) {
  return new Promise((resolve) => {
    v7UiState.confirm = {
      title: opts.title ?? '确认操作',
      text: opts.text ?? '',
      ok: opts.ok ?? '确认',
      cancel: opts.cancel ?? '取消',
      danger: opts.danger === true,
      resolve,
    }
  })
}

/** 单行/多行输入框：返回输入文本，取消返回 null */
export function v7Ask(opts = {}) {
  return new Promise((resolve) => {
    v7UiState.ask = {
      title: opts.title ?? '请输入',
      label: opts.label ?? '',
      placeholder: opts.placeholder ?? '',
      value: opts.value ?? '',
      ok: opts.ok ?? '确定',
      cancel: opts.cancel ?? '取消',
      multiline: opts.multiline === true,
      required: opts.required !== false,
      resolve,
    }
  })
}

export function settleConfirm(ok) {
  const cur = v7UiState.confirm
  v7UiState.confirm = null
  cur?.resolve?.(!!ok)
}

export function settleAsk(value) {
  const cur = v7UiState.ask
  v7UiState.ask = null
  cur?.resolve?.(value)
}