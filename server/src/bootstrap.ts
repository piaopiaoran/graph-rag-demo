import { applyLangsmithEnv } from "./config";

// 必须在 langchain / langgraph 之前执行，否则 tracing 读不到环境变量
applyLangsmithEnv();