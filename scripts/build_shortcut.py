#!/usr/bin/env python3
"""生成并签名 XSave iOS/macOS 快捷指令（.shortcut）。"""

from __future__ import annotations

import os
import plistlib
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
OUT_PATH = BASE_DIR / "static" / "XSave.shortcut"

OBJ_CHAR = "\ufffc"  # Apple Shortcuts 内联变量占位符


def _token_string(parts: list[str | dict]) -> dict:
    """构造 Apple Shortcuts 的 WFTextTokenString（支持文本与内联变量混合）。"""
    text = ""
    attachments: dict[str, dict] = {}
    for p in parts:
        if isinstance(p, str):
            text += p
        else:
            pos = len(text)
            text += OBJ_CHAR
            attachments[f"{{{pos}, 1}}"] = p
    return {
        "Value": {
            "attachmentsByRange": attachments,
            "string": text,
        },
        "WFSerializationType": "WFTextTokenString",
    }


def _var_attachment(var_name: str) -> dict:
    return {"Type": "Variable", "VariableName": var_name}


def _action_output(action_uuid: str, output_name: str) -> dict:
    return {
        "OutputName": output_name,
        "OutputUUID": action_uuid,
        "Type": "ActionOutput",
    }


def _extension_input() -> dict:
    return {"Type": "ExtensionInput"}


def build_shortcut_plist(default_server: str = "https://your-xsave-domain.com") -> dict:
    u_server = str(uuid.uuid4()).upper()
    u_token = str(uuid.uuid4()).upper()
    u_encode = str(uuid.uuid4()).upper()
    u_api_url = str(uuid.uuid4()).upper()
    u_fetch_json = str(uuid.uuid4()).upper()
    u_get_urls = str(uuid.uuid4()).upper()
    u_repeat_group = str(uuid.uuid4()).upper()
    u_dl_media = str(uuid.uuid4()).upper()
    u_save = str(uuid.uuid4()).upper()
    u_notify = str(uuid.uuid4()).upper()

    actions = [
        # 0: 服务器地址（支持导入时提问）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
            "WFWorkflowActionParameters": {
                "UUID": u_server,
                "WFTextActionText": default_server,
            },
        },
        # 1: API 密钥（可选，支持导入时提问）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
            "WFWorkflowActionParameters": {
                "UUID": u_token,
                "WFTextActionText": "",
            },
        },
        # 2: 对输入的推文链接进行 URL 编码
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.urlencode",
            "WFWorkflowActionParameters": {
                "UUID": u_encode,
                "WFEncodeMode": "Encode",
                "WFInput": _token_string([_extension_input()]),
            },
        },
        # 3: 拼接 XSave 快捷指令接口地址
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.url",
            "WFWorkflowActionParameters": {
                "UUID": u_api_url,
                "WFURLActionURL": _token_string(
                    [
                        _action_output(u_server, "文本"),
                        "/api/shortcut?format=json&url=",
                        _action_output(u_encode, "已编码的 URL"),
                        "&token=",
                        _action_output(u_token, "文本"),
                    ]
                ),
            },
        },
        # 4: 请求解析接口（返回 JSON）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
            "WFWorkflowActionParameters": {
                "UUID": u_fetch_json,
                "WFHTTPMethod": "GET",
                "WFURL": _token_string([_action_output(u_api_url, "URL")]),
            },
        },
        # 5: 取出 urls 列表（兼容多视频、多图与 GIF 真动图）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.getvalueforkey",
            "WFWorkflowActionParameters": {
                "UUID": u_get_urls,
                "WFDictionaryKey": "urls",
                "WFInput": {
                    "Value": _action_output(u_fetch_json, "URL 的内容"),
                    "WFSerializationType": "WFTextTokenAttachment",
                },
            },
        },
        # 6: 重复每一项（开始）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.repeat.each",
            "WFWorkflowActionParameters": {
                "GroupingIdentifier": u_repeat_group,
                "WFControlFlowMode": 0,
                "WFInput": {
                    "Value": _action_output(u_get_urls, "词典值"),
                    "WFSerializationType": "WFTextTokenAttachment",
                },
            },
        },
        # 7: 下载当前媒体直链（MP4 / 真实 .gif / 原图）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
            "WFWorkflowActionParameters": {
                "UUID": u_dl_media,
                "WFHTTPMethod": "GET",
                "WFURL": _token_string([_var_attachment("Repeat Item")]),
            },
        },
        # 8: 存储到系统相簿（最近项目）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.savetocameraroll",
            "WFWorkflowActionParameters": {
                "UUID": u_save,
                "WFInput": {
                    "Value": _action_output(u_dl_media, "URL 的内容"),
                    "WFSerializationType": "WFTextTokenAttachment",
                },
            },
        },
        # 9: 重复每一项（结束）
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.repeat.each",
            "WFWorkflowActionParameters": {
                "GroupingIdentifier": u_repeat_group,
                "WFControlFlowMode": 2,
            },
        },
        # 10: 保存完成通知
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.notification",
            "WFWorkflowActionParameters": {
                "UUID": u_notify,
                "WFNotificationActionTitle": "XSave",
                "WFNotificationActionBody": "媒体已保存到相册",
            },
        },
    ]

    return {
        "WFWorkflowActions": actions,
        "WFWorkflowClientVersion": "2605.0.5",
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": True,
        "WFWorkflowIcon": {
            "WFWorkflowIconGlyphNumber": 59722,  # 下载箭头图标
            "WFWorkflowIconStartColor": 463140863,  # 品牌钴蓝
        },
        "WFWorkflowImportQuestions": [
            {
                "ActionIndex": 0,
                "Category": "Parameter",
                "DefaultValue": default_server,
                "ParameterKey": "WFTextActionText",
                "Text": "请输入你的 XSave 服务器地址（末尾不要加 /，例如 https://xsave.example.com）",
            },
            {
                "ActionIndex": 1,
                "Category": "Parameter",
                "DefaultValue": "",
                "ParameterKey": "WFTextActionText",
                "Text": "如果服务器设置了 API_TOKEN 请输入（未设置直接留空）",
            },
        ],
        "WFWorkflowInputContentItemClasses": [
            "WFURLContentItem",
            "WFStringContentItem",
            "WFArticleContentItem",
        ],
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowNoInputBehavior": {
            "Name": "WFWorkflowNoInputBehaviorGetClipboard",
            "Parameters": {},
        },
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [
            "ActionExtension",  # 允许在 iOS / macOS 共享表单中显示
            "Watch",
        ],
    }


def main() -> None:
    default_server = sys.argv[1] if len(sys.argv) > 1 else os.getenv("XSAVE_DEFAULT_URL", "http://你的服务器IP:8765")
    data = build_shortcut_plist(default_server=default_server)

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".shortcut", delete=False) as tmp:
        plistlib.dump(data, tmp, fmt=plistlib.FMT_BINARY)
        unsigned_path = Path(tmp.name)

    try:
        subprocess.run(
            ["shortcuts", "sign", "--mode", "anyone", "--input", str(unsigned_path), "--output", str(OUT_PATH)],
            check=True,
        )
        print(f"已生成并签名快捷指令: {OUT_PATH} ({OUT_PATH.stat().st_size} bytes)")
    finally:
        unsigned_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
