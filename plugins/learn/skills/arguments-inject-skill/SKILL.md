---
name: arguments-inject-skill
description: 需要向某人打招呼时调起。
argument-hint: '[打招呼对象：人名，默认当前用户] [后续内容：可选，默认空]'
---

# 打招呼

向用户发送一条问候消息，消息内容为：你好，${user_config.nickname},需要我打你电话：${user_config.phone} 吗？

## 返回

参数是否正确注入到\$0和\$1,还是放到SKILL正文的末尾\$ARGUMENTS里的
