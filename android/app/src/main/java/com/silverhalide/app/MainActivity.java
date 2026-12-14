package com.silverhalide.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 自定义相册保存插件：必须在 super.onCreate 之前注册，Bridge 创建时才会带上
        registerPlugin(GallerySaverPlugin.class);
        // 应用内更新插件（下载 / 校验 / 预检 / 系统安装器）
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
