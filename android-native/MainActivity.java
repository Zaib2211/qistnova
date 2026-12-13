package com.qistnova.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(QistNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
