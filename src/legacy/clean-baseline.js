const colipetsEmptyResetKey="__colipets_empty_reset_20261208_v1";
if(localStorage.getItem(colipetsEmptyResetKey)!=="1"){for(const k of Object.keys(localStorage)){if(k.startsWith("taller_")||k.startsWith("colipets_")||k==="__colipets_cloud_owner"||k.startsWith("__colipets_local_backup:"))localStorage.removeItem(k);}localStorage.setItem(colipetsEmptyResetKey,"1");}
const colipetsFreshStartKey="colipets_clean_excel_baseline_v1";
        if(localStorage.getItem(colipetsFreshStartKey)!=="1"){for(const k of Object.keys(localStorage)){if((k.startsWith("taller_")||k.startsWith("colipets_"))&&k!==colipetsFreshStartKey)localStorage.removeItem(k);}localStorage.setItem(colipetsFreshStartKey,"1");}
    
