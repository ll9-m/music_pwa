package com.localmusic.player;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(SafPickerPlugin.class);
    super.onCreate(savedInstanceState);
  }
}
