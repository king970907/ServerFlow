import axios from 'axios'

/** 全專案唯一的 axios instance；base URL 只在這裡讀環境變數 */
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api'

export const http = axios.create({ baseURL: API_BASE_URL, timeout: 15_000 })
