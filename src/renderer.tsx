import React from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { TooltipProvider } from '@/components/ui/tooltip';
import App from './ui/App';
import ScrollActivity from './components/ScrollActivity';
import './index.css';

const container = document.getElementById('root');
if (!container) throw new Error('缺少应用挂载节点');
createRoot(container).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        cssVar: { key: 'xz-ant' },
        token: {
          colorPrimary: '#176b63',
          borderRadius: 8,
          fontSize: 14,
          motion: false,
        },
      }}
      getPopupContainer={(node) => {
        const container = node?.closest('.xz-legacy');
        return container instanceof HTMLElement ? container : document.body;
      }}
    >
      <TooltipProvider>
        <ScrollActivity />
        <App />
      </TooltipProvider>
    </ConfigProvider>
  </React.StrictMode>,
);
