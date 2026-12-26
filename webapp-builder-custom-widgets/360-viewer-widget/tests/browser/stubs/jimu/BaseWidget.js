// Stand-in for Web AppBuilder's jimu/BaseWidget: a templated dijit widget. The harness page passes
// templateString (Widget.html), nls, config and map the way WAB's widget manager does.
define(['dojo/_base/declare', 'dijit/_WidgetBase', 'dijit/_TemplatedMixin'], function (declare, _WidgetBase, _TemplatedMixin) {
  return declare([_WidgetBase, _TemplatedMixin], {
    onOpen: function () {},
    onClose: function () {},
    resize: function () {}
  });
});
