const colipetsEmptyResetKey="__colipets_empty_reset_20261208_v3";
const colipetsResetRequired=localStorage.getItem(colipetsEmptyResetKey)!=="1";
if(colipetsResetRequired){
    const migrationMarker=localStorage.getItem("colipets_xlsm_migrated_sha256_v1");
    for(const k of Object.keys(localStorage)){
        if(k.startsWith("taller_")||k.startsWith("colipets_")||k==="__colipets_cloud_owner"||k.startsWith("__colipets_local_backup:"))localStorage.removeItem(k);
    }
    localStorage.setItem("colipets_master_seed_v1","1");
    if(migrationMarker)localStorage.setItem("colipets_xlsm_migrated_sha256_v1",migrationMarker);
    localStorage.setItem(colipetsEmptyResetKey,"1");
}
const colipetsFreshStartKey="colipets_clean_excel_baseline_v1";
if(localStorage.getItem(colipetsFreshStartKey)!=="1"){
    for(const k of Object.keys(localStorage)){
        if((k.startsWith("taller_")||k.startsWith("colipets_"))&&k!==colipetsFreshStartKey&&k!=="colipets_master_seed_v1"&&k!=="colipets_xlsm_migrated_sha256_v1")localStorage.removeItem(k);
    }
    localStorage.setItem(colipetsFreshStartKey,"1");
}
if(colipetsResetRequired){
    localStorage.setItem("colipets_master_seed_v1","1");
    localStorage.setItem("taller_mp_vla","[]");
    localStorage.setItem("taller_pt_vla","[]");
}
    
