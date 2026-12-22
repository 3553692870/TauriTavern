import { bootstrapTauriMain } from './tauri/main/bootstrap.js';
// 开箱应用内新手引导（高亮分步带操作；AGPL 衍生修改，需随源码公开）。
import './tauri/onboarding/in-app-guide.js';
// 开箱极简模式：默认收纳复杂设置，提供“高级设置”开关与开源入口。
import './tauri/onboarding/simple-mode.js';
// 开箱一键连接助手：选服务商、直达 Key 申请、自动填 BaseURL/模型并连接。
import './tauri/onboarding/connect-assistant.js';

bootstrapTauriMain();

export { bootstrapTauriMain };
