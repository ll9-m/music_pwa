package com.localmusic.player;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.Locale;

/** Android SAF：选目录、递归列出音频文件、读取文件内容。 */
@CapacitorPlugin(name = "SafPicker")
public class SafPickerPlugin extends Plugin {

  private static final String[] AUDIO_EXT = {
      "mp3", "flac", "m4a", "aac", "ogg", "oga", "opus", "wav", "webm", "lrc", "krc"
  };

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

  @PluginMethod()
  public void listFiles(PluginCall call) {
    String uriString = call.getString("uri");
    if (uriString == null) {
      call.reject("缺少 uri");
      return;
    }
    try {
      Uri treeUri = Uri.parse(uriString);
      String rootId = DocumentsContract.getTreeDocumentId(treeUri);
      JSArray out = new JSArray();
      walk(getContext().getContentResolver(), treeUri, rootId, "", out, 0);
      JSObject ret = new JSObject();
      ret.put("files", out);
      call.resolve(ret);
    } catch (Exception e) {
      call.reject("列举文件失败: " + e.getMessage());
    }
  }

  private void walk(ContentResolver resolver, Uri treeUri, String parentId, String prefix,
                    JSArray out, int depth) {
    if (depth > 20) return;
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentId);
    String[] projection = {
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        OpenableColumns.DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
        DocumentsContract.Document.COLUMN_SIZE,
        DocumentsContract.Document.COLUMN_LAST_MODIFIED
    };
    Cursor cursor = resolver.query(children, projection, null, null, null);
    if (cursor == null) return;
    try {
      while (cursor.moveToNext()) {
        String docId = cursor.getString(0);
        String name = cursor.getString(1);
        String mime = cursor.getString(2);
        if (docId == null || name == null) continue;
        if (mime != null && mime.equals(DocumentsContract.Document.MIME_TYPE_DIR)) {
          walk(resolver, treeUri, docId, prefix + name + "/", out, depth + 1);
        } else if (isSupported(name)) {
          JSObject item = new JSObject();
          item.put("uri", DocumentsContract.buildDocumentUriUsingTree(treeUri, docId).toString());
          item.put("name", name);
          item.put("path", prefix + name);
          item.put("mime", mime == null ? guessMime(name) : mime);
          item.put("size", cursor.getLong(3));
          item.put("modified", cursor.getLong(4));
          out.put(item);
        }
      }
    } finally {
      cursor.close();
    }
  }

  private static boolean isSupported(String name) {
    int dot = name.lastIndexOf('.');
    if (dot < 0) return false;
    String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
    for (String candidate : AUDIO_EXT) if (candidate.equals(ext)) return true;
    return false;
  }

  private static String guessMime(String name) {
    int dot = name.lastIndexOf('.');
    if (dot < 0) return "application/octet-stream";
    String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
    if ("lrc".equals(ext) || "krc".equals(ext)) return "text/plain";
    return "audio/mpeg";
  }

  @PluginMethod()
  public void readFile(PluginCall call) {
    String uriString = call.getString("uri");
    if (uriString == null) {
      call.reject("缺少 uri");
      return;
    }
    try {
      InputStream is = getContext().getContentResolver().openInputStream(Uri.parse(uriString));
      if (is == null) {
        call.reject("无法打开文件");
        return;
      }
      ByteArrayOutputStream bos = new ByteArrayOutputStream();
      byte[] buffer = new byte[16384];
      int n;
      try {
        while ((n = is.read(buffer)) > 0) bos.write(buffer, 0, n);
      } finally {
        is.close();
      }
      JSObject ret = new JSObject();
      ret.put("base64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
      call.resolve(ret);
    } catch (Exception e) {
      call.reject("读取文件失败: " + e.getMessage());
    }
  }
}
