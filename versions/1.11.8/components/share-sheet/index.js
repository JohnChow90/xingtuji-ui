/**
 * share-sheet — 全局分享「双出口」统一面板（2026-10-02 一期）
 *
 * 套微信原版分享面板版式：底部弹层 + 把手 + 三个图标方块一行 + 取消。
 * 三出口：
 *   ① 转发给朋友：button open-type="share"（走页面既有 onShareAppMessage，零改动）
 *   ② 转发到朋友圈：生成竖版卡 → wx.showShareImageMenu（基础库 2.14.3+；低版本降级保存+提示）
 *   ③ 保存图片：生成竖版卡 → wx.saveImageToPhotosAlbum（隐私协议三分支，抄家长中心）
 *
 * 生成中：两个图标位转圈 + 「生成中…」置灰，取消可点；同 scene+同 card 缓存秒开；
 * 失败：toast「分享卡没生成出来，重试一下？」+ 复原，不留空白浮层。
 *
 * 属性：
 *   show          面板显隐
 *   scene         分享场景名（与缩略图同一 scene，如 lesson_top；埋点用）
 *   card          竖版卡参数（utils/share-poster.js 字段表；含 qrScene）
 *   externalPath  外部已有图路径（家长卡复用现有成长卡时传，不新画）
 * 事件：close / （埋点在组件内直接走 Track）
 */
var SharePoster = require('../../utils/share-poster.js');
var Track = require('../../utils/track.js');

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    show: { type: Boolean, value: false },
    scene: { type: String, value: '' },
    card: { type: Object, value: null },
    externalPath: { type: String, value: '' }
  },
  data: {
    generating: false,
    genFailed: false,
    path: '',
    pathKey: ''
  },
  observers: {
    'show, externalPath': function (show, externalPath) {
      // 打开面板：外部已有图（家长卡）直接就位
      if (show && externalPath) {
        this.setData({ path: externalPath, pathKey: 'external', genFailed: false });
      }
      if (!show) {
        this.setData({ generating: false });
      }
    }
  },
  methods: {
    /** 阻断冒泡（点面板本体不关） */
    noop: function () {},

    onClose: function () {
      this.triggerEvent('close');
    },

    /** ① 转发给朋友：open-type=share 自动唤起转发；只做埋点 + 关面板 */
    onChat: function () {
      Track.shareChannelClick({ scene: this.data.scene, channel: 'chat' });
      this.triggerEvent('close');
    },

    /** 取卡图路径（外部路径 > 缓存 > 现画）；生成中 reject('busy') 防重复点 */
    ensurePath: function () {
      var self = this;
      if (this.data.path && this.data.pathKey === this._cacheKey()) {
        return Promise.resolve(this.data.path);
      }
      if (this.data.generating) return Promise.reject(new Error('busy'));
      if (!this.data.card || !this.data.card.qrScene) {
        return Promise.reject(new Error('nocard'));
      }
      this.setData({ generating: true, genFailed: false });
      return SharePoster.draw(this, 'shareCardCanvas', this.data.card).then(function (path) {
        Track.shareCardGen({ scene: self.data.scene, ok: true });
        self.setData({ generating: false, path: path, pathKey: self._cacheKey() });
        return path;
      }).catch(function (e) {
        Track.shareCardGen({ scene: self.data.scene, ok: false });
        self.setData({ generating: false, genFailed: true });
        throw e;
      });
    },

    /** 缓存键：同 scene + 同卡数据只生成一次 */
    _cacheKey: function () {
      var c = this.data.card || {};
      return this.data.scene + '|' + JSON.stringify(c);
    },

    /** ② 转发到朋友圈：竖版卡 → 官方图片分享菜单；低版本降级「保存 + 提示」 */
    onPoster: function () {
      var self = this;
      if (this.data.generating) return;
      Track.shareChannelClick({ scene: this.data.scene, channel: 'poster' });
      this.ensurePath().then(function (path) {
        self.triggerEvent('close');
        if (typeof wx.showShareImageMenu === 'function') {
          Track.shareCardAction({ scene: self.data.scene, action: 'moments' });
          wx.showShareImageMenu({
            path: path,
            fail: function () {}
          });
        } else {
          // 基础库 < 2.14.3：降级为保存 + 提示（保证三格都能用）
          wx.saveImageToPhotosAlbum({
            filePath: path,
            success: function () {
              Track.shareCardAction({ scene: self.data.scene, action: 'save' });
              wx.showToast({ title: '已保存到相册，去朋友圈发一下', icon: 'none', duration: 2500 });
            },
            fail: function () {
              wx.showToast({ title: '保存失败，请重试', icon: 'none' });
            }
          });
        }
      }).catch(function (e) {
        if (e && e.message === 'busy') return;
        wx.showToast({ title: '分享卡没生成出来，重试一下？', icon: 'none' });
      });
    },

    /** ③ 保存图片：竖版卡 → 相册（隐私协议三分支，抄家长中心 onSavePoster） */
    onSave: function () {
      var self = this;
      if (this.data.generating) return;
      this.ensurePath().then(function (path) {
        wx.saveImageToPhotosAlbum({
          filePath: path,
          success: function () {
            Track.shareCardAction({ scene: self.data.scene, action: 'save' });
            wx.showToast({ title: '已保存到相册', icon: 'success' });
          },
          fail: function (err) {
            var msg = (err && err.errMsg) ? String(err.errMsg) : '';
            console.warn('[ShareSheet] 保存分享卡失败：', msg);
            var isPrivacyError = msg.indexOf('privacy agreement') >= 0 || msg.indexOf('scope is not declared') >= 0;

            if (isPrivacyError) {
              wx.getPrivacySetting({
                success: function (ps) {
                  wx.showModal({
                    title: '隐私协议未生效',
                    content: '后台隐私指引未声明相册权限或未审核通过。\n诊断：needAuthorization=' +
                      ps.needAuthorization + '，协议名=' + (ps.privacyContractName || '无') +
                      '。请到公众平台检查指引状态为「已通过」且含「相册（仅写入）」',
                    showCancel: false,
                    confirmText: '知道了'
                  });
                },
                fail: function (psErr) {
                  var pm = (psErr && psErr.errMsg) ? String(psErr.errMsg) : '未知';
                  wx.showModal({
                    title: '隐私协议未生效',
                    content: '诊断接口失败：' + pm + '\n原始错误：' + msg,
                    showCancel: false,
                    confirmText: '知道了'
                  });
                }
              });
              return;
            }

            if (msg.indexOf('auth') >= 0 || msg.indexOf('deny') >= 0 || msg.indexOf('authorize') >= 0) {
              wx.showModal({
                title: '需要相册权限',
                content: '保存分享卡需要相册权限，请在设置中开启',
                confirmText: '去设置',
                success: function (r) {
                  if (r.confirm) wx.openSetting({});
                }
              });
            } else if (msg.indexOf('cancel') < 0) {
              wx.showModal({
                title: '保存失败',
                content: '分享卡暂时保存失败，请稍后重试（' + msg.split(':').pop() + '）',
                showCancel: false,
                confirmText: '知道了'
              });
            }
          }
        });
      }).catch(function (e) {
        if (e && e.message === 'busy') return;
        wx.showToast({ title: '分享卡没生成出来，重试一下？', icon: 'none' });
      });
    }
  }
});
