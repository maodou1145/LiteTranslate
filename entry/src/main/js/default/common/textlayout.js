export default class textlayout {
    /**
     * 近似计算轻量智能穿戴设备中，text组件中显示的文本在特定样式下的布局高度。
     * 特定样式为 style = "width : 322px; text-align : left; font-size : 30px; letter-spacing : 2px;"
     * @param str text组件中要显示的文本
     */
    static getTextHeight(str, widthPx=322) {
        return 40 * this.getTextLayout(str, widthPx) + 50;
    }

    /**
     * 近似计算轻量智能穿戴设备中，text组件中显示的文本在特定样式下的布局行数
     * 特定样式为 style = "width : 322px; text-align : left; font-size : 30px; letter-spacing : 2px;"
     * @param str text组件中要排版的文本
     * @param widthPx=322 排版每行的宽度
     */
    static getTextLayout(str, widthPx=322) {
        let rowNum = 1;
        let rowPx = 0;
        let charPx = 0;
        let charCode = 0;
        let i = 0;
        while (i < str.length) {
            charCode = str.charCodeAt(i);
            charPx = this.getCharPx(charCode);
            if (charCode == 10 || charCode == 13) {
                rowPx = 0;
                rowNum += 1;
                i++;
                continue;
            }
            //如果是期望行数排版模式，则最后一行计算自定义宽度偏移
            //添加字符宽度到这一行中
            if (rowPx + charPx <= widthPx) {
                rowPx += charPx;
            } else {
                rowPx = charPx;
                rowNum += 1;
            }
            if (charCode >= 0xD800 && charCode <= 0xDBFF) { //对于双码点字符（如生僻字，emoji等的）特殊判断，因为jerryscript未更新到es6
                i+=2; //跳过下一个字节，即实际上跳过整个字符。
            } else {
                i++; //单码点字符正常处理
            }
        }
        return rowNum //str文本在特定样式下的行数
    }

    /**
     * 近似计算每个字符在特定样式下的宽度。
     * 特定样式为 style = "width : 322px; text-align : left; font-size : 30px; letter-spacing : 2px;"
     * @param charCode 字符的charCode
     */
    static getCharPx(charCode) {
        let charPx = 0;
        //判断这个字符的宽度
        if (charCode > 128) { //中字符
            charPx = 32;
        } else if (charCode >= 48 && charCode <= 57) { //数字
            charPx = 22;
        } else if (charCode >= 97 && charCode <= 122) { //小写字母
            if (charCode == 116 || charCode == 105 || charCode == 106 || charCode == 108) { //比较窄的几个字符tjil
                charPx = 9.875;
            } else if (charCode == 109) { //m比较宽
                charPx = 31
            } else if (charCode == 119) { //w比较宽
                charPx = 28
            } else {
                charPx = 20.3;
            }
        } else if (charCode >= 65 && charCode <= 90) { //大写字母
            if (charCode == 73) { //I比较窄，单独判断
                charPx = 10;
            } else if (charCode == 87) { //W比较宽
                charPx = 35;
            } else if (charCode == 77) { //M比较宽
                charPx = 31;
            } else { //其他字母平均23.5
                charPx = 23.5;
            }
        } else if (charCode >= 0 && charCode <= 128) { //其他英文字符
            if (charCode == 32) { //空格比较窄
                charPx = 9;
            } else {
                charPx = 21
            }
        }
        return charPx;
    }
}