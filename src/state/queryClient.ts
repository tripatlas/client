/**
 * React Query 客户端（单例）。
 * ---------------------------------------------------------------
 * 【为什么单独成模块】连接切换（登录服务端 / 退回本地）时必须
 * `queryClient.clear()` —— 否则上一个数据源的计划列表、账单会留在缓存里，
 * 页面短暂显示「别人的数据」。登录页与 `App` 都需要这个实例，
 * 放在 `App.tsx` 里会形成 `App → router → LoginPage → App` 的循环依赖。
 */
import { QueryClient } from '@tanstack/react-query';

/** 全局查询客户端。 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});
