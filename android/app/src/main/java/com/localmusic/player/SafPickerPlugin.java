package com.localmusic.player;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Android SAF 目录授权入口，供 JS 侧 SafPicker.pickDirectory() 调用。 */
@CapacitorPlugin(name = "SafPicker")
public class SafPickerPlugin extends Plugin {

  @PluginMethod()
  public void pickDirectory(PluginCall call) {
    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
    startActivityForResult(call, intent, "handleDirectory");
  }

  @ActivityCallback
  private void handleDirectory(PluginCall call, ActivityResult result) {
    if (result.getResultCode() != Activity.RESULT_OK
        || result.getData() == null || result.getData().getData() == null) {
      call.reject("cancelled");
      return;
    }
    Uri uri = result.getData().getData();
    try {
      getContext().getContentResolver()
          .takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
    } catch (Exception ignored) {
      // 部分机型不需要持久化授权，继续返回 URI
    }
    JSObject ret = new JSObject();
    ret.put("uri", uri.toString());
    try {
      ret.put("name", DocumentsContract.getTreeDocumentId(uri));
    } catch (Exception e) {
      ret.put("name", "音乐文件夹");
    }
    call.resolve(ret);
  }
}
