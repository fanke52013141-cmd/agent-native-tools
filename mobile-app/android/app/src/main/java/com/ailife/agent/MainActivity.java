package com.ailife.agent;

import android.os.Bundle;

import com.ailife.agent.reminders.StrongRemindersPlugin;
import com.ailife.agent.updater.AppUpdaterPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StrongRemindersPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
