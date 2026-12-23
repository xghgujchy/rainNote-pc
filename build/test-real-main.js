// 用真实主进程启动 + 检查渲染层是否正常 boot（通过临时注入的测试钩子）
const { spawn } = require('child_process');
const path = require('path');
