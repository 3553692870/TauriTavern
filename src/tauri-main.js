import { bootstrapTauriMain } from './tauri/main/bootstrap.js';
// 开箱应用内新手引导（高亮分步带操作；AGPL 衍生修改，需随源码公开）。
import './tauri/onboarding/in-app-guide.js';

bootstrapTauriMain();

export { bootstrapTauriMain };
