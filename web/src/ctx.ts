import { createContext, useContext } from 'react'
import type { Config } from './lib/types'
export type App = { config: Config | null; dark: boolean; refreshKey: number; reloadConfig: () => void }
export const AppCtx = createContext<App>({ config: null, dark: false, refreshKey: 0, reloadConfig: () => {} })
export const useApp = () => useContext(AppCtx)
