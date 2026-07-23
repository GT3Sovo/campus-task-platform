/**
 * 轻量 EJS 布局中间件
 * 在 EJS 模板中注入 layout() 函数，用法同 express-ejs-layouts：
 *   <% layout('layout') %>
 * 然后渲染指定布局文件，子视图内容注入为 body 变量。
 */
function ejsLayout(req, res, next) {
  const originalRender = res.render.bind(res);

  // 闭包：存储当前请求中模板调用 layout() 设置的文件名
  let _layoutFile = null;

  // 注入 layout() 到模板可用的作用域
  res.locals.layout = function (name) {
    _layoutFile = name;
  };

  res.render = function (view, options, callback) {
    const opts = Object.assign({}, options);
    _layoutFile = null;

    // 提取 layout 控制参数，避免遮蔽 res.locals.layout 函数
    const layoutOpt = opts.layout;
    delete opts.layout;

    const done = (err, html) => {
      if (err) {
        if (callback) return callback(err);
        if (next) return next(err);
        return;
      }

      // layout === false 显式跳过布局包裹
      if (layoutOpt === false) {
        if (callback) return callback(null, html);
        return res.send(html);
      }

      if (_layoutFile) {
        // 有布局：把子视图输出作为 body 注入布局
        opts.body = html;
        originalRender(_layoutFile, opts, callback || ((err2, finalHtml) => {
          if (err2) return next ? next(err2) : undefined;
          res.send(finalHtml);
        }));
      } else {
        // 无布局：直接输出
        if (callback) return callback(null, html);
        res.send(html);
      }
    };

    originalRender(view, opts, done);
  };

  next();
}

module.exports = ejsLayout;